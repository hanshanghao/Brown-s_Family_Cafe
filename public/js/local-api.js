'use strict';

(() => {
  const STORAGE_KEY = 'bfc_local_db_v1';
  const DEMO_ADMIN_PASSWORD = 'browns-admin-2026';
  const menuSeed = (typeof window !== 'undefined' && window.BFC_MENU) ||
    (typeof require === 'function' ? require('./menu-seed.js') : []);

  const pad2 = n => String(n).padStart(2, '0');
  const nowStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
      `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  };
  const rid = () => Math.random().toString(36).slice(2, 10);

  function freshDb() {
    return {
      members: [],
      sessions: {},
      promos: [{
        id: 1, code: 'WELCOME100', title: 'Welcome Gift — NT$100 Off',
        description: "A one-time NT$100 treat for joining the Brown's Family. Auto-applies to your first online order.",
        kind: 'amount', value: 100, min_spend: 0, max_discount: null,
        starts_at: null, expires_at: null, active: 1, is_welcome: 1,
        per_member_limit: 1, created_at: nowStr()
      }],
      redemptions: [],
      orders: [],
      seq: { member: 0, promo: 1, order: 0 }
    };
  }

  let db;
  try {
    db = JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch (_) { db = null; }
  if (!db || typeof db !== 'object' || !Array.isArray(db.members)) {
    db = freshDb();
    persist();
  }

  function persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(db)); } catch (_) {}
  }

  class LocalError extends Error {
    constructor(status, message) {
      super(message);
      this.localStatus = status;
    }
  }

  function normalizePhone(raw) {
    if (typeof raw !== 'string') return null;
    let digits = raw.replace(/[\s\-().]/g, '');
    if (/^0\d{9}$/.test(digits)) digits = '+886' + digits.slice(1);
    else if (/^886\d{9}$/.test(digits)) digits = '+' + digits;
    if (!/^\+\d{10,13}$/.test(digits) && !/^\d{9,15}$/.test(digits)) return null;
    return digits;
  }

  const normalizeName = raw =>
    typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ').slice(0, 40) : '';

  const publicMember = m => ({
    id: m.id, name: m.name, phone: m.phone,
    memberSince: m.created_at,
    welcomeGranted: !!m.welcome_granted,
    welcomeUsed: !!m.welcome_used
  });

  const promoShape = p => ({
    code: p.code, title: p.title, description: p.description,
    kind: p.kind, value: p.value, minSpend: p.min_spend,
    maxDiscount: p.max_discount, expiresAt: p.expires_at
  });

  function promoActive(p) {
    const t = nowStr();
    if (!p.active) return false;
    if (p.starts_at && t < p.starts_at) return false;
    if (p.expires_at && t > p.expires_at) return false;
    return true;
  }

  function availablePromos(memberId) {
    const list = [];
    const member = db.members.find(m => m.id === memberId);
    if (!member) return list;
    if (member.welcome_granted && !member.welcome_used) {
      const w = db.promos.find(p => p.is_welcome === 1 && p.active);
      if (w && promoActive(w))
        list.push({ ...promoShape(w), source: 'welcome', label: 'Welcome gift · one-time NT$100 off' });
    }
    for (const p of db.promos) {
      if (p.is_welcome || !promoActive(p)) continue;
      const used = db.redemptions.filter(r => r.member_id === memberId && r.promo_id === p.id).length;
      if (used < p.per_member_limit)
        list.push({ ...promoShape(p), source: 'member', id: p.id });
    }
    return list;
  }

  function computeDiscount(promo, subtotal) {
    if (subtotal < promo.min_spend) return 0;
    let d = promo.kind === 'amount'
      ? Math.min(promo.value, subtotal)
      : subtotal * promo.value / 100;
    if (promo.max_discount != null) d = Math.min(d, promo.max_discount);
    return Math.round(d * 100) / 100;
  }

  const effectiveStatus = order => {
    if (order.status_manual) return order.status;
    if (order.status === 'cancelled') return 'cancelled';
    const elapsed = (Date.now() - new Date(order.created_at.replace(' ', 'T')).getTime()) / 1000;
    if (elapsed < 45) return 'received';
    if (elapsed < 180) return 'preparing';
    if (elapsed < 420) return 'ready';
    return 'completed';
  };

  const orderView = o => ({
    orderNo: o.order_no, status: effectiveStatus(o), pickup: o.pickup,
    subtotal: o.subtotal, discount: o.discount, total: o.total, note: o.note,
    createdAt: o.created_at, items: o.items.map(i => ({ ...i }))
  });

  function findMenuItem(id) {
    return menuSeed.find(it => it.id === id && it.available);
  }

  function placeOrder(member, body) {
    const rawItems = Array.isArray(body?.items) ? body.items : [];
    if (!rawItems.length) throw new LocalError(400, 'Your tray is empty.');
    if (rawItems.length > 50) throw new LocalError(400, 'Too many line items.');

    const lines = [];
    for (const it of rawItems) {
      const row = findMenuItem(String(it.id));
      if (!row) throw new LocalError(400, `Menu item unavailable: ${it.id}`);
      const qty = Math.floor(Number(it.qty));
      if (!Number.isFinite(qty) || qty < 1 || qty > 30) throw new LocalError(400, 'Invalid quantity.');
      lines.push({ row, qty, opts: typeof it.options === 'string' ? it.options.slice(0, 120) : '' });
    }

    const subtotal = Math.round(lines.reduce((s, l) => s + l.row.price * l.qty, 0) * 100) / 100;

    const code = typeof body?.promoCode === 'string' ? body.promoCode.trim() : '';
    let promo = null, discount = 0;
    if (code) {
      promo = db.promos.find(p => p.code === code);
      if (!promo || !promoActive(promo)) throw new LocalError(400, 'This promotion is not available.');
      if (promo.is_welcome) {
        if (!(member.welcome_granted === 1) || member.welcome_used === 1)
          throw new LocalError(400, 'Welcome offer already used.');
      } else {
        const used = db.redemptions.filter(r => r.member_id === member.id && r.promo_id === promo.id).length;
        if (used >= promo.per_member_limit) throw new LocalError(400, 'You have already used this promotion.');
      }
      discount = computeDiscount(promo, subtotal);
      if (discount <= 0) throw new LocalError(400, `Minimum spend NT$${promo.min_spend} for this promotion.`);
    }

    const total = Math.max(0, Math.round((subtotal - discount) * 100) / 100);
    const pickup = ['asap', '15min', '30min'].includes(body?.pickup) ? body.pickup : 'asap';
    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 200) : '';

    let orderNo;
    do {
      orderNo = 'BFC-' + Array.from(crypto.getRandomValues(new Uint8Array(3)))
        .map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    } while (db.orders.some(o => o.order_no === orderNo));

    const orderId = ++db.seq.order;
    db.orders.push({
      id: orderId, order_no: orderNo, member_id: member.id,
      subtotal, discount, total,
      promo_id: promo ? promo.id : null,
      status: 'received', status_manual: false,
      note, pickup, created_at: nowStr(),
      items: lines.map(l => ({
        item_id: l.row.id, name: l.row.name, qty: l.qty,
        unit_price: l.row.price, options: l.opts
      }))
    });

    if (promo) {
      db.redemptions.push({
        id: db.redemptions.length + 1, member_id: member.id,
        promo_id: promo.id, order_id: orderId, redeemed_at: nowStr()
      });
      if (promo.is_welcome) member.welcome_used = 1;
    }

    persist();
    return orderView(db.orders.find(o => o.id === orderId));
  }

  function adminCreatePromo(b) {
    const code = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
    const title = String(b.title || '').trim().slice(0, 80);
    const kind = b.kind === 'percent' ? 'percent' : 'amount';
    const value = Number(b.value);
    if (!code) throw new LocalError(400, 'Promo code required.');
    if (!title) throw new LocalError(400, 'Title required.');
    if (!Number.isFinite(value) || value <= 0 || (kind === 'percent' && value > 90))
      throw new LocalError(400, 'Invalid discount value.');
    if (db.promos.some(p => p.code === code)) throw new LocalError(400, 'That code already exists.');
    db.promos.push({
      id: ++db.seq.promo, code, title,
      description: String(b.description || '').trim().slice(0, 200),
      kind, value,
      min_spend: Math.max(0, Number(b.minSpend) || 0),
      max_discount: kind === 'percent' && Number.isFinite(Number(b.maxDiscount)) ? Number(b.maxDiscount) : null,
      starts_at: b.startsAt ? String(b.startsAt).slice(0, 19) : null,
      expires_at: b.expiresAt ? String(b.expiresAt).slice(0, 19) : null,
      active: 1, is_welcome: 0, per_member_limit: 1, created_at: nowStr()
    });
    persist();
    return { ok: true };
  }

  const routes = {
    'GET menu': () => ({
      categories: ['coffee', 'tea', 'brunch', 'dessert'],
      items: menuSeed.filter(i => i.available).map(({ available, sort, ...rest }) => rest)
    }),

    'POST members/register': body => {
      const name = normalizeName(body?.name);
      const phone = normalizePhone(body?.phone || '');
      if (name.length < 1) throw new LocalError(400, 'Please tell us your name.');
      if (!phone) throw new LocalError(400, 'Please enter a valid phone number.');
      let member = db.members.find(m => m.phone === phone);
      let isNew = false;
      if (!member) {
        member = {
          id: ++db.seq.member, phone, name, created_at: nowStr(),
          welcome_granted: 1, welcome_used: 0
        };
        db.members.push(member);
        isNew = true;
      } else if (member.name !== name) {
        member.name = name;
      }
      const token = rid() + rid();
      db.sessions[token] = member.id;
      persist();
      return {
        isNew, token, member: publicMember(member),
        promos: availablePromos(member.id),
        welcomeAwarded: isNew, welcomeValue: 100
      };
    },

    'POST members/login': body => {
      const phone = normalizePhone(body?.phone || '');
      if (!phone) throw new LocalError(400, 'Please enter a valid phone number.');
      const member = db.members.find(m => m.phone === phone);
      if (!member) throw new LocalError(404, 'No membership found. Scan the cafe QR code to join!');
      const token = rid() + rid();
      db.sessions[token] = member.id;
      persist();
      return { token, member: publicMember(member), promos: availablePromos(member.id) };
    },

    'GET me': (body, ctx) => {
      const member = ctx.member;
      return { member: publicMember(member), promos: availablePromos(member.id) };
    },

    'POST me/rename': (body, ctx) => {
      const name = normalizeName(body?.name);
      if (name.length < 1) throw new LocalError(400, 'Name cannot be empty.');
      ctx.member.name = name;
      persist();
      return { ok: true, name };
    },

    'POST logout': (body, ctx) => {
      delete db.sessions[ctx.token];
      persist();
      return { ok: true };
    },

    'GET orders': (body, ctx) =>
      ({ orders: db.orders.filter(o => o.member_id === ctx.member.id)
          .sort((a, b) => b.id - a.id).slice(0, 30).map(orderView) }),

    'POST orders': (body, ctx) => {
      const order = placeOrder(ctx.member, body);
      const fresh = db.members.find(m => m.id === ctx.member.id);
      return {
        ok: true, order,
        member: publicMember(fresh),
        promos: availablePromos(fresh.id)
      };
    },

    'GET promos/public': () => ({
      promos: db.promos
        .filter(p => !p.is_welcome && promoActive(p))
        .sort((a, b) => b.id - a.id).slice(0, 5)
        .map(p => ({ code: p.code, title: p.title, description: p.description }))
    }),

    'POST admin/login': (body, ctx) => {
      if (ctx.adminToken !== DEMO_ADMIN_PASSWORD) throw new LocalError(401, 'Wrong password.');
      return { ok: true };
    },

    'GET admin/stats': () => ({
      members: db.members.length,
      orders: db.orders.filter(o => effectiveStatus(o) !== 'cancelled').length,
      revenue: Math.round(db.orders
        .filter(o => effectiveStatus(o) !== 'cancelled')
        .reduce((s, o) => s + o.total, 0) * 100) / 100,
      welcomesUsed: db.members.filter(m => m.welcome_used === 1).length,
      welcomesOpen: db.members.filter(m => m.welcome_granted === 1 && m.welcome_used === 0).length
    }),

    'GET admin/orders': () => ({
      orders: [...db.orders].sort((a, b) => b.id - a.id).slice(0, 100).map(o => {
        const m = db.members.find(mm => mm.id === o.member_id);
        return {
          orderNo: o.order_no, status: effectiveStatus(o), total: o.total,
          discount: o.discount, subtotal: o.subtotal, pickup: o.pickup,
          createdAt: o.created_at, memberName: m?.name || '', memberPhone: m?.phone || '',
          items: o.items.map(i => ({ ...i }))
        };
      })
    }),

    'GET admin/members': () => ({
      members: [...db.members].sort((a, b) => b.id - a.id).slice(0, 500).map(m => {
        const orders = db.orders.filter(o => o.member_id === m.id && effectiveStatus(o) !== 'cancelled');
        return {
          id: m.id, phone: m.phone, name: m.name, memberSince: m.created_at,
          welcomeGranted: !!m.welcome_granted, welcomeUsed: !!m.welcome_used,
          orderCount: orders.length,
          spent: Math.round(orders.reduce((s, o) => s + o.total, 0) * 100) / 100
        };
      })
    }),

    'GET admin/promos': () => ({
      promos: [...db.promos].sort((a, b) => b.is_welcome - a.is_welcome || b.id - a.id).map(p => ({
        id: p.id, code: p.code, title: p.title, description: p.description,
        kind: p.kind, value: p.value, minSpend: p.min_spend, maxDiscount: p.max_discount,
        startsAt: p.starts_at, expiresAt: p.expires_at, active: !!p.active,
        isWelcome: !!p.is_welcome,
        redemptions: db.redemptions.filter(r => r.promo_id === p.id).length
      }))
    }),

    'POST admin/promos': body => adminCreatePromo(body),

    'PATCH admin/orders/_': (body, ctx, sub) => {
      const orderNo = sub.split('/')[2];
      const status = String(body?.status || '');
      if (!['received', 'preparing', 'ready', 'completed', 'cancelled'].includes(status))
        throw new LocalError(400, 'Invalid status.');
      const order = db.orders.find(o => o.order_no === orderNo);
      if (!order) throw new LocalError(404, 'Order not found.');
      order.status = status;
      order.status_manual = true;
      persist();
      return { ok: true };
    },

    'PATCH admin/promos/_': (body, ctx, sub) => {
      const id = Number(sub.split('/')[2]);
      const p = db.promos.find(pp => pp.id === id);
      if (!p) throw new LocalError(404, 'Promo not found.');
      if (p.is_welcome) throw new LocalError(400, 'The welcome offer cannot be modified.');
      p.active = body?.active ? 1 : 0;
      persist();
      return { ok: true };
    },

    'DELETE admin/promos/_': (body, ctx, sub) => {
      const id = Number(sub.split('/')[2]);
      const p = db.promos.find(pp => pp.id === id);
      if (!p) throw new LocalError(404, 'Promo not found.');
      if (p.is_welcome) throw new LocalError(400, 'The welcome offer cannot be deleted.');
      db.redemptions = db.redemptions.filter(r => r.promo_id !== id);
      db.promos = db.promos.filter(pp => pp.id !== id);
      persist();
      return { ok: true };
    }
  };

  function handle(method, path, body, opts = {}) {
    const sub = path.replace(/^\/?api\/?/, '');
    let key = `${method} ${sub}`;
    let target = sub;

    const dynamic = [
      [/^admin\/orders\/[^/]+$/, 'admin/orders/_'],
      [/^admin\/promos\/\d+$/, 'admin/promos/_']
    ];
    for (const [re, name] of dynamic) {
      if ((method === 'PATCH' || method === 'DELETE') && re.test(sub)) { target = sub; break; }
    }

    let handler = null;
    for (const k of Object.keys(routes)) {
      const m = k.slice(0, k.indexOf(' '));
      const p = k.slice(k.indexOf(' ') + 1);
      if (m !== method) continue;
      if (p.endsWith('/_')) {
        if (target.startsWith(p.slice(0, -2))) { handler = routes[k]; break; }
      } else if (p === target) { handler = routes[k]; break; }
    }
    if (!handler) throw new LocalError(404, 'Not found.');

    const needsAdmin = sub.startsWith('admin/');
    if (needsAdmin && opts.adminToken !== DEMO_ADMIN_PASSWORD)
      throw new LocalError(401, sub === 'admin/login' ? 'Wrong password.' : 'Unauthorized.');

    if (sub === 'logout') {
      if (opts.token && db.sessions[opts.token]) {
        delete db.sessions[opts.token];
        persist();
      }
      return { ok: true };
    }

    const memberRoute = ['me', 'me/rename', 'orders'].includes(target);
    let ctx = {};
    if (memberRoute) {
      const memberId = opts.token ? db.sessions[opts.token] : undefined;
      const member = memberId ? db.members.find(m => m.id === memberId) : null;
      if (!member) {
        const err = new LocalError(401, 'Please sign in to continue.');
        err.authExpired = !!opts.token;
        throw err;
      }
      ctx = { member, token: opts.token };
    }
    if (needsAdmin) ctx.adminToken = opts.adminToken;

    return handler(body, ctx, target);
  }

  const LocalAPI = { handle, isDemoMode: true, DEMO_ADMIN_PASSWORD };

  if (typeof module !== 'undefined' && module.exports) module.exports = LocalAPI;
  if (typeof window !== 'undefined') window.LocalAPI = LocalAPI;
})();
