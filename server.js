'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');

function loadEnvFile() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadEnvFile();

const db = require('./lib/db');

const PORT = Number(process.env.PORT || 3000);
const SITE_URL = (process.env.SITE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'browns-admin-2026';
const CAFE_NAME = "Brown's Family Cafe";

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (req.path.startsWith('/api')) res.setHeader('Cache-Control', 'no-store');
  next();
});

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

function normalizePhone(raw) {
  if (typeof raw !== 'string') return null;
  let digits = raw.replace(/[\s\-().]/g, '');
  if (/^0\d{9}$/.test(digits)) digits = '+886' + digits.slice(1);
  else if (/^886\d{9}$/.test(digits)) digits = '+' + digits;
  if (!/^\+\d{10,13}$/.test(digits) && !/^\d{9,15}$/.test(digits)) return null;
  return digits;
}

function normalizeName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ').slice(0, 40);
}

function createSession(memberId) {
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, member_id, created_at) VALUES (?, ?, ?)').run(token, memberId, now());
  return token;
}

function memberFromReq(req) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) throw new ApiError(401, 'Please sign in to continue.');
  const row = db.prepare(`
    SELECT m.* FROM sessions s JOIN members m ON m.id = s.member_id WHERE s.token = ?
  `).get(token);
  if (!row) throw new ApiError(401, 'Session expired. Please sign in again.');
  req.member = row;
  req.sessionToken = token;
  return row;
}

function adminOk(req) {
  const provided = req.get('x-admin-token') || '';
  const a = Buffer.from(provided);
  const b = Buffer.from(ADMIN_PASSWORD);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function publicMember(m) {
  return {
    id: m.id,
    name: m.name,
    phone: m.phone,
    memberSince: m.created_at,
    welcomeGranted: !!m.welcome_granted,
    welcomeUsed: !!m.welcome_used
  };
}

function promoActive(p) {
  const t = now();
  if (!p.active) return false;
  if (p.starts_at && t < p.starts_at) return false;
  if (p.expires_at && t > p.expires_at) return false;
  return true;
}

function promoShape(p) {
  return {
    code: p.code,
    title: p.title,
    description: p.description,
    kind: p.kind,
    value: p.value,
    minSpend: p.min_spend,
    maxDiscount: p.max_discount,
    expiresAt: p.expires_at
  };
}

function availablePromosForMember(memberId, welcomeGranted, welcomeUsed) {
  const list = [];
  if (welcomeGranted && !welcomeUsed) {
    const w = db.prepare('SELECT * FROM promos WHERE is_welcome = 1 AND active = 1').get();
    if (w && promoActive(w)) {
      list.push({ ...promoShape(w), source: 'welcome', label: 'Welcome gift · one-time NT$100 off' });
    }
  }
  const occasional = db.prepare(`
    SELECT * FROM promos
    WHERE active = 1 AND is_welcome = 0 AND (starts_at IS NULL OR starts_at <= ?)
      AND (expires_at IS NULL OR expires_at >= ?)
    ORDER BY created_at DESC
  `).all(now(), now());
  for (const p of occasional) {
    if (!promoActive(p)) continue;
    const used = db.prepare(
      'SELECT COUNT(*) AS n FROM redemptions WHERE member_id = ? AND promo_id = ?'
    ).get(memberId, p.id).n;
    if (used < p.per_member_limit) {
      list.push({ ...promoShape(p), source: 'member', id: p.id });
    }
  }
  return list;
}

function computeDiscount(promo, subtotal) {
  if (subtotal < promo.min_spend) return 0;
  let d = promo.kind === 'amount'
    ? Math.min(promo.value, subtotal)
    : subtotal * (promo.value / 100);
  if (promo.max_discount != null) d = Math.min(d, promo.max_discount);
  return Math.round(d * 100) / 100;
}

function newOrderNo() {
  for (;;) {
    const no = 'BFC-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const exists = db.prepare('SELECT 1 FROM orders WHERE order_no = ?').get(no);
    if (!exists) return no;
  }
}

const rateBuckets = new Map();
function rateLimit(key, max, windowMs) {
  const t = Date.now();
  const arr = (rateBuckets.get(key) || []).filter(ts => t - ts < windowMs);
  if (arr.length >= max) return false;
  arr.push(t);
  rateBuckets.set(key, arr);
  if (rateBuckets.size > 5000) rateBuckets.clear();
  return true;
}

app.get('/api/menu', (req, res) => {
  const items = db.prepare(`
    SELECT id, category, name, name_zh, description, price, emoji, popular
    FROM menu_items WHERE available = 1 ORDER BY sort
  `).all();
  res.json({ categories: ['coffee', 'tea', 'brunch', 'dessert'], items });
});

app.post('/api/members/register', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!rateLimit(`reg:${ip}`, 12, 60 * 60 * 1000)) {
    throw new ApiError(429, 'Too many attempts. Please try again later.');
  }
  const name = normalizeName(req.body?.name);
  const phone = normalizePhone(req.body?.phone || '');
  if (name.length < 1) throw new ApiError(400, 'Please tell us your name.');
  if (!phone) throw new ApiError(400, 'Please enter a valid phone number.');

  let member = db.prepare('SELECT * FROM members WHERE phone = ?').get(phone);
  let isNew = false;
  if (!member) {
    const info = db.prepare(
      'INSERT INTO members (phone, name, created_at, welcome_granted) VALUES (?, ?, ?, 1)'
    ).run(phone, name, now());
    member = db.prepare('SELECT * FROM members WHERE id = ?').get(info.lastInsertRowid);
    isNew = true;
  } else if (member.name !== name) {
    db.prepare('UPDATE members SET name = ? WHERE id = ?').run(name, member.id);
    member.name = name;
  }
  const token = createSession(member.id);
  const promos = availablePromosForMember(member.id, member.welcome_granted === 1, member.welcome_used === 1);
  res.json({
    isNew,
    token,
    member: publicMember(member),
    promos,
    welcomeAwarded: isNew,
    welcomeValue: 100
  });
});

app.post('/api/members/login', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!rateLimit(`login:${ip}`, 20, 60 * 60 * 1000)) {
    throw new ApiError(429, 'Too many attempts. Please try again later.');
  }
  const phone = normalizePhone(req.body?.phone || '');
  if (!phone) throw new ApiError(400, 'Please enter a valid phone number.');
  const member = db.prepare('SELECT * FROM members WHERE phone = ?').get(phone);
  if (!member) throw new ApiError(404, 'No membership found. Scan the cafe QR code to join!');
  const token = createSession(member.id);
  res.json({
    token,
    member: publicMember(member),
    promos: availablePromosForMember(member.id, member.welcome_granted === 1, member.welcome_used === 1)
  });
});

app.get('/api/me', (req, res) => {
  const m = memberFromReq(req);
  res.json({
    member: publicMember(m),
    promos: availablePromosForMember(m.id, m.welcome_granted === 1, m.welcome_used === 1)
  });
});

app.post('/api/me/rename', (req, res) => {
  const m = memberFromReq(req);
  const name = normalizeName(req.body?.name);
  if (name.length < 1) throw new ApiError(400, 'Name cannot be empty.');
  db.prepare('UPDATE members SET name = ? WHERE id = ?').run(name, m.id);
  res.json({ ok: true, name });
});

app.post('/api/logout', (req, res) => {
  try {
    memberFromReq(req);
    db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sessionToken);
  } catch (_) { /* already signed out */ }
  res.json({ ok: true });
});

app.get('/api/orders', (req, res) => {
  const m = memberFromReq(req);
  const orders = db.prepare(
    'SELECT * FROM orders WHERE member_id = ? ORDER BY id DESC LIMIT 30'
  ).all(m.id);
  const itemStmt = db.prepare(`
    SELECT item_id, name, qty, unit_price, options FROM order_items WHERE order_id = ?
  `);
  res.json({
    orders: orders.map(o => ({
      orderNo: o.order_no,
      status: o.status,
      pickup: o.pickup,
      subtotal: o.subtotal,
      discount: o.discount,
      total: o.total,
      note: o.note,
      createdAt: o.created_at,
      items: itemStmt.all(o.id)
    }))
  });
});

app.get('/api/orders/:orderNo', (req, res) => {
  const m = memberFromReq(req);
  const o = db.prepare('SELECT * FROM orders WHERE order_no = ? AND member_id = ?')
    .get(req.params.orderNo, m.id);
  if (!o) throw new ApiError(404, 'Order not found.');
  res.json({
    order: {
      orderNo: o.order_no,
      status: o.status,
      pickup: o.pickup,
      subtotal: o.subtotal,
      discount: o.discount,
      total: o.total,
      note: o.note,
      createdAt: o.created_at,
      items: db.prepare(
        'SELECT item_id, name, qty, unit_price, options FROM order_items WHERE order_id = ?'
      ).all(o.id)
    }
  });
});

app.post('/api/orders', (req, res) => {
  const m = memberFromReq(req);
  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
  if (!rawItems.length) throw new ApiError(400, 'Your tray is empty.');
  if (rawItems.length > 50) throw new ApiError(400, 'Too many line items.');

  const getItem = db.prepare('SELECT * FROM menu_items WHERE id = ? AND available = 1');
  const lines = [];
  for (const it of rawItems) {
    const row = getItem.get(String(it.id));
    if (!row) throw new ApiError(400, `Menu item unavailable: ${it.id}`);
    const qty = Math.floor(Number(it.qty));
    if (!Number.isFinite(qty) || qty < 1 || qty > 30) throw new ApiError(400, 'Invalid quantity.');
    const opts = typeof it.options === 'string' ? it.options.slice(0, 120) : '';
    lines.push({ row, qty, opts });
  }

  const subtotal = Math.round(lines.reduce((s, l) => s + l.row.price * l.qty, 0) * 100) / 100;

  const promoCode = typeof req.body?.promoCode === 'string' ? req.body.promoCode.trim() : '';
  let promo = null;
  let discount = 0;
  if (promoCode) {
    const p = db.prepare('SELECT * FROM promos WHERE code = ?').get(promoCode);
    if (!p || !promoActive(p)) throw new ApiError(400, 'This promotion is not available.');
    if (p.is_welcome) {
      if (!(m.welcome_granted === 1) || m.welcome_used === 1) {
        throw new ApiError(400, 'Welcome offer already used.');
      }
    } else {
      const used = db.prepare(
        'SELECT COUNT(*) AS n FROM redemptions WHERE member_id = ? AND promo_id = ?'
      ).get(m.id, p.id).n;
      if (used >= p.per_member_limit) throw new ApiError(400, 'You have already used this promotion.');
    }
    discount = computeDiscount(p, subtotal);
    if (discount <= 0) throw new ApiError(400, `Minimum spend NT$${p.min_spend} for this promotion.`);
    promo = p;
  }

  const total = Math.max(0, Math.round((subtotal - discount) * 100) / 100);
  const pickup = ['asap', '15min', '30min'].includes(req.body?.pickup) ? req.body.pickup : 'asap';
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 200) : '';

  const placeOrder = db.transaction(() => {
    const orderNo = newOrderNo();
    const info = db.prepare(`
      INSERT INTO orders (order_no, member_id, subtotal, discount, total, promo_id, status, note, pickup, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'received', ?, ?, ?)
    `).run(orderNo, m.id, subtotal, discount, total, promo ? promo.id : null, note, pickup, now());
    const orderId = Number(info.lastInsertRowid);
    const insItem = db.prepare(`
      INSERT INTO order_items (order_id, item_id, name, qty, unit_price, options)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const l of lines) insItem.run(orderId, l.row.id, l.row.name, l.qty, l.row.price, l.opts);
    if (promo) {
      db.prepare(
        'INSERT INTO redemptions (member_id, promo_id, order_id, redeemed_at) VALUES (?, ?, ?, ?)'
      ).run(m.id, promo.id, orderId, now());
      if (promo.is_welcome) {
        db.prepare('UPDATE members SET welcome_used = 1 WHERE id = ?').run(m.id);
      }
    }
    return orderNo;
  });

  const orderNo = placeOrder();
  const fresh = db.prepare('SELECT * FROM members WHERE id = ?').get(m.id);
  res.status(201).json({
    ok: true,
    order: {
      orderNo,
      status: 'received',
      pickup,
      subtotal,
      discount,
      total,
      note,
      createdAt: now(),
      items: lines.map(l => ({
        item_id: l.row.id, name: l.row.name, qty: l.qty,
        unit_price: l.row.price, options: l.opts
      }))
    },
    member: publicMember(fresh),
    promos: availablePromosForMember(fresh.id, fresh.welcome_granted === 1, fresh.welcome_used === 1)
  });
});

app.get('/api/promos/public', (req, res) => {
  const rows = db.prepare(`
    SELECT code, title, description FROM promos
    WHERE active = 1 AND is_welcome = 0 AND (starts_at IS NULL OR starts_at <= ?)
      AND (expires_at IS NULL OR expires_at >= ?)
    ORDER BY created_at DESC LIMIT 5
  `).all(now(), now());
  res.json({ promos: rows.map(r => ({ code: r.code, title: r.title, description: r.description })) });
});

app.post('/api/admin/login', (req, res) => {
  if (!adminOk(req)) throw new ApiError(401, 'Wrong password.');
  res.json({ ok: true });
});

app.get('/api/admin/stats', (req, res) => {
  if (!adminOk(req)) throw new ApiError(401, 'Unauthorized.');
  const members = db.prepare('SELECT COUNT(*) AS n FROM members').get().n;
  const orders = db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status != 'cancelled'").get().n;
  const revenue = db.prepare(
    "SELECT COALESCE(SUM(total),0) AS v FROM orders WHERE status NOT IN ('cancelled')"
  ).get().v;
  const welcomesUsed = db.prepare('SELECT COUNT(*) AS n FROM members WHERE welcome_used = 1').get().n;
  const welcomesOpen = db.prepare(
    'SELECT COUNT(*) AS n FROM members WHERE welcome_granted = 1 AND welcome_used = 0'
  ).get().n;
  res.json({ members, orders, revenue, welcomesUsed, welcomesOpen });
});

app.get('/api/admin/orders', (req, res) => {
  if (!adminOk(req)) throw new ApiError(401, 'Unauthorized.');
  const rows = db.prepare(`
    SELECT o.*, m.name AS member_name, m.phone AS member_phone
    FROM orders o JOIN members m ON m.id = o.member_id
    ORDER BY o.id DESC LIMIT 100
  `).all();
  const itemStmt = db.prepare('SELECT name, qty, unit_price, options FROM order_items WHERE order_id = ?');
  res.json({
    orders: rows.map(o => ({
      orderNo: o.order_no, status: o.status, total: o.total, discount: o.discount,
      subtotal: o.subtotal, pickup: o.pickup, createdAt: o.created_at,
      memberName: o.member_name, memberPhone: o.member_phone,
      items: itemStmt.all(o.id)
    }))
  });
});

app.patch('/api/admin/orders/:orderNo', (req, res) => {
  if (!adminOk(req)) throw new ApiError(401, 'Unauthorized.');
  const status = String(req.body?.status || '');
  if (!['received', 'preparing', 'ready', 'completed', 'cancelled'].includes(status)) {
    throw new ApiError(400, 'Invalid status.');
  }
  const r = db.prepare('UPDATE orders SET status = ? WHERE order_no = ?').run(status, req.params.orderNo);
  if (r.changes === 0) throw new ApiError(404, 'Order not found.');
  res.json({ ok: true });
});

app.get('/api/admin/members', (req, res) => {
  if (!adminOk(req)) throw new ApiError(401, 'Unauthorized.');
  const rows = db.prepare(`
    SELECT m.id, m.phone, m.name, m.created_at, m.welcome_granted, m.welcome_used,
           (SELECT COUNT(*) FROM orders o WHERE o.member_id = m.id AND o.status != 'cancelled') AS order_count,
           COALESCE((SELECT SUM(o.total) FROM orders o WHERE o.member_id = m.id AND o.status NOT IN ('cancelled')), 0) AS spent
    FROM members m ORDER BY m.id DESC LIMIT 500
  `).all();
  res.json({ members: rows.map(r => ({
    id: r.id, phone: r.phone, name: r.name, memberSince: r.created_at,
    welcomeGranted: !!r.welcome_granted, welcomeUsed: !!r.welcome_used,
    orderCount: r.order_count, spent: r.spent
  }))});
});

app.get('/api/admin/promos', (req, res) => {
  if (!adminOk(req)) throw new ApiError(401, 'Unauthorized.');
  const rows = db.prepare(`
    SELECT p.*, (SELECT COUNT(*) FROM redemptions r WHERE r.promo_id = p.id) AS redemptions
    FROM promos p ORDER BY p.is_welcome DESC, p.id DESC
  `).all();
  res.json({ promos: rows.map(p => ({
    id: p.id, code: p.code, title: p.title, description: p.description,
    kind: p.kind, value: p.value, minSpend: p.min_spend, maxDiscount: p.max_discount,
    startsAt: p.starts_at, expiresAt: p.expires_at, active: !!p.active,
    isWelcome: !!p.is_welcome, redemptions: p.redemptions
  }))});
});

app.post('/api/admin/promos', (req, res) => {
  if (!adminOk(req)) throw new ApiError(401, 'Unauthorized.');
  const b = req.body || {};
  const code = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
  const title = String(b.title || '').trim().slice(0, 80);
  const kind = b.kind === 'percent' ? 'percent' : 'amount';
  const value = Number(b.value);
  if (!code) throw new ApiError(400, 'Promo code required.');
  if (!title) throw new ApiError(400, 'Title required.');
  if (!Number.isFinite(value) || value <= 0 || (kind === 'percent' && value > 90)) {
    throw new ApiError(400, 'Invalid discount value.');
  }
  const exists = db.prepare('SELECT 1 FROM promos WHERE code = ?').get(code);
  if (exists) throw new ApiError(400, 'That code already exists.');
  db.prepare(`
    INSERT INTO promos (code, title, description, kind, value, min_spend, max_discount, starts_at, expires_at, active, is_welcome, per_member_limit)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 1)
  `).run(
    code, title,
    String(b.description || '').trim().slice(0, 200),
    kind, value,
    Math.max(0, Number(b.minSpend) || 0),
    kind === 'percent' && Number.isFinite(Number(b.maxDiscount)) ? Number(b.maxDiscount) : null,
    b.startsAt ? String(b.startsAt).slice(0, 19) : null,
    b.expiresAt ? String(b.expiresAt).slice(0, 19) : null
  );
  res.status(201).json({ ok: true });
});

app.patch('/api/admin/promos/:id', (req, res) => {
  if (!adminOk(req)) throw new ApiError(401, 'Unauthorized.');
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new ApiError(400, 'Invalid promotion id.');
  const p = db.prepare('SELECT * FROM promos WHERE id = ?').get(id);
  if (!p) throw new ApiError(404, 'Promo not found.');
  if (p.is_welcome) throw new ApiError(400, 'The welcome offer cannot be modified.');
  const active = req.body?.active ? 1 : 0;
  db.prepare('UPDATE promos SET active = ? WHERE id = ?').run(active, p.id);
  res.json({ ok: true });
});

app.delete('/api/admin/promos/:id', (req, res) => {
  if (!adminOk(req)) throw new ApiError(401, 'Unauthorized.');
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new ApiError(400, 'Invalid promotion id.');
  const p = db.prepare('SELECT * FROM promos WHERE id = ?').get(id);
  if (!p) throw new ApiError(404, 'Promo not found.');
  if (p.is_welcome) throw new ApiError(400, 'The welcome offer cannot be deleted.');
  db.prepare('DELETE FROM redemptions WHERE promo_id = ?').run(p.id);
  db.prepare('DELETE FROM promos WHERE id = ?').run(p.id);
  res.json({ ok: true });
});

app.get('/qr.svg', async (req, res, next) => {
  try {
    const target = req.query.to ? String(req.query.to) : SITE_URL + '/';
    const svg = await QRCode.toString(target, {
      type: 'svg',
      margin: 1,
      width: 512,
      color: { dark: '#2b1a10', light: '#00000000' },
      errorCorrectionLevel: 'M'
    });
    res.type('image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(svg);
  } catch (err) {
    next(err);
  }
});

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.use('/api', (req, res, next) => next(new ApiError(404, 'Not found.')));

app.use((err, req, res, next) => {
  if (err instanceof ApiError) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error('[error]', err.message);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

app.listen(PORT, () => {
  console.log(`${CAFE_NAME} is pouring at ${SITE_URL} (port ${PORT})`);
});
