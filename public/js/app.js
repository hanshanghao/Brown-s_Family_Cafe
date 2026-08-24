'use strict';

(() => {
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

  const state = {
    token: localStorage.getItem('bfc_token') || null,
    member: safeParse('bfc_member', null),
    promos: [],
    menu: null,
    cart: safeParse('bfc_cart', []),
    selectedPromo: null,
    signupMode: 'join',
    pendingCheckout: false,
    pollTimer: null,
    adminToken: sessionStorage.getItem('bfc_admin') || ''
  };

  function safeParse(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function installPattern() {
    const tile = document.getElementById('pattern-tile');
    if (!tile || !window.XMLSerializer) return;
    try {
      const xml = new XMLSerializer().serializeToString(tile);
      const url = `url("data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(xml)))}")`;
      document.body.style.setProperty('--char-pattern', url);
    } catch (_) {}
  }

  const saveAuth = () => {
    if (state.token && state.member) {
      localStorage.setItem('bfc_token', state.token);
      localStorage.setItem('bfc_member', JSON.stringify(state.member));
    } else {
      localStorage.removeItem('bfc_token');
      localStorage.removeItem('bfc_member');
    }
  };
  const saveCart = () => {
    localStorage.setItem('bfc_cart', JSON.stringify(state.cart));
    updateCartBadge();
  };

  const NT = n => `NT$${Number(n) % 1 === 0 ? Number(n).toLocaleString() : Number(n).toFixed(2)}`;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  async function api(path, { method = 'GET', body } = {}) {
    try {
      return await BfcApi.request(path, { method, body });
    } catch (err) {
      if (err && err.authExpired && state.token) signOut(true);
      throw new Error((err && err.message) || 'Something went wrong.');
    }
  }

  function toast(msg, type = '') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `<span>${type === 'ok' ? '✅' : type === 'bad' ? '⚠️' : '☕'}</span><span>${esc(msg)}</span>`;
    $('#toasts').appendChild(el);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 320);
    }, 3400);
  }

  function confettiBurst() {
    const canvas = $('#confetti-canvas');
    const ctx = canvas.getContext('2d');
    canvas.width = innerWidth * devicePixelRatio;
    canvas.height = innerHeight * devicePixelRatio;
    ctx.scale(devicePixelRatio, devicePixelRatio);
    const colors = ['#b46a32', '#d9a441', '#4c7a4f', '#e5c185', '#fff3df'];
    const parts = Array.from({ length: 140 }, () => ({
      x: innerWidth * (0.2 + Math.random() * 0.6),
      y: -20 - Math.random() * 120,
      w: 6 + Math.random() * 6,
      h: 9 + Math.random() * 7,
      vy: 2.2 + Math.random() * 3,
      vx: -1.6 + Math.random() * 3.2,
      rot: Math.random() * Math.PI,
      vr: -0.14 + Math.random() * 0.28,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));
    const t0 = performance.now();
    (function frame(t) {
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (const p of parts) {
        p.x += p.vx; p.y += p.vy; p.vy += 0.05; p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (t - t0 < 3800) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, innerWidth, innerHeight);
    })(t0);
  }

  function findItem(id) {
    return (state.menu?.items || []).find(i => i.id === id);
  }

  function cartCount() {
    return state.cart.reduce((s, l) => s + l.qty, 0);
  }

  function cartSubtotal() {
    return state.cart.reduce((s, l) => {
      const it = findItem(l.id);
      return s + (it ? it.price * l.qty : 0);
    }, 0);
  }

  function addToCart(id, qty = 1) {
    const line = state.cart.find(l => l.id === id);
    if (line) line.qty = Math.min(30, line.qty + qty);
    else state.cart.push({ id, qty });
    saveCart();
    toast('Added to your tray', 'ok');
    const badge = $('#cart-count');
    badge.classList.remove('bump');
    requestAnimationFrame(() => badge.classList.add('bump'));
  }

  function setQty(id, qty) {
    const i = state.cart.findIndex(l => l.id === id);
    if (i < 0) return;
    if (qty <= 0) state.cart.splice(i, 1);
    else state.cart[i].qty = Math.min(30, qty);
    saveCart();
    renderCartSheet();
  }

  function updateCartBadge() {
    const n = cartCount();
    const b = $('#cart-count');
    b.hidden = n === 0;
    b.textContent = n > 99 ? '99+' : n;
  }

  function signOut(silent = false) {
    api('/api/logout').catch(() => {});
    state.token = null;
    state.member = null;
    state.promos = [];
    state.selectedPromo = null;
    saveAuth();
    BfcApi.setToken(null);
    if (!silent) {
      toast('Signed out. Come back soon!');
      route();
    }
  }

  function applyAuth(data) {
    state.token = data.token;
    state.member = data.member;
    localStorage.setItem('bfc_token', data.token);
    localStorage.setItem('bfc_member', JSON.stringify(data.member));
    BfcApi.setToken(data.token);
  }

  async function refreshMe() {
    if (!state.token) return;
    try {
      const d = await api('/api/me');
      state.member = d.member;
      state.promos = d.promos;
      saveAuth();
    } catch (_) { /* handled via 401 */ }
  }

  /* ---------- Sheets & modals ---------- */

  const scrim = $('#scrim');
  const openSheet = id => { $(id).classList.add('open'); scrim.classList.add('show'); document.body.style.overflow = 'hidden'; };
  const closeSheets = () => {
    $$('.sheet').forEach(s => s.classList.remove('open'));
    scrim.classList.remove('show');
    document.body.style.overflow = '';
    $$('.modal').forEach(m => m.classList.remove('open'));
  };
  scrim.addEventListener('click', () => { closeSheets(); stopPolling(); });
  $$('.sheet-close').forEach(b => b.addEventListener('click', () => { closeSheets(); stopPolling(); }));
  addEventListener('keydown', e => { if (e.key === 'Escape') { closeSheets(); stopPolling(); } });

  function openModal(id) {
    $(id).classList.add('open');
    scrim.classList.add('show');
    document.body.style.overflow = 'hidden';
  }

  /* ---------- Home ---------- */

  const CATEGORY_LABELS = {
    coffee: ['☕', 'Coffee'], tea: ['🫖', 'Tea'], brunch: ['🍳', 'Brunch & Mains'], dessert: ['🍰', 'Sweets']
  };

  async function loadMenu(force = false) {
    if (state.menu && !force) return state.menu;
    state.menu = await api('/api/menu');
    return state.menu;
  }

  async function renderHome() {
    const v = $('#view-home');
    const m = state.member;

    const heroCta = m
      ? `<button class="btn btn-primary" data-goto="#/rewards">🎟️ View my rewards</button>
         <button class="btn btn-ghost" data-scroll="#menu-anchor">Browse the menu ↓</button>`
      : `<button class="btn btn-primary btn-lg" data-action="join">🎁 Join & claim NT$100</button>
         <button class="btn btn-ghost" data-scroll="#menu-anchor">Browse the menu ↓</button>`;

    v.innerHTML = `
      <div class="hero">
        <span class="bean">🫘</span><span class="bean">☕</span><span class="bean">🥐</span><span class="bean">✨</span>
        <div class="hero-inner">
          <span class="hero-kicker">Est. with love · 台灣味咖啡館</span>
          <h1>Slow mornings,<br /><em>warm bites,</em> family.</h1>
          <p>Order ahead online, skip the wait, and collect your treats at the counter.
             Join our family with a quick scan — your first order comes with <strong>NT$100 off</strong>, on us.</p>
          <div class="hero-cta">${heroCta}</div>
          <div class="hero-stats">
            <span class="hero-stat">🔥 Freshly roasted daily</span>
            <span class="hero-stat">🥟 Taiwanese classics</span>
            <span class="hero-stat">⚡ Ready in ~10 min</span>
            <span class="hero-stat">🎁 Member-only perks</span>
          </div>
        </div>
        <svg class="hero-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-brown"/></svg>
        <svg class="hero-char mini-a" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-conny"/></svg>
        <svg class="hero-char mini-b" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-sally"/></svg>
      </div>
      <div class="promo-marquee" id="promo-marquee"></div>
      <div id="menu-anchor"></div>
      <div class="menu-head">
        <h2>The Menu</h2>
        <span>${m ? `Welcome back, ${esc(m.name.split(' ')[0])} 👋` : 'Tap any item to add'}</span>
      </div>
      <div class="chips-row" id="chips-row">
        <button class="chip active" data-cat="all">All</button>
        ${Object.entries(CATEGORY_LABELS).map(([k, [e, l]]) =>
          `<button class="chip" data-cat="${k}">${e} ${l}</button>`).join('')}
      </div>
      <div class="menu-grid" id="menu-grid"></div>
    `;
    bindHomeEvents(v);
    renderSkeletons($('#menu-grid'));
    loadMenu().then(menu => { renderChipsAndGrid(v, menu); }).catch(e => toast(e.message, 'bad'));
    loadPublicPromos();

    if (!m) {
      setTimeout(() => {
        if (!sessionStorage.getItem('bfc_nudged') && !$('.sheet.open')) {
          sessionStorage.setItem('bfc_nudged', '1');
        }
      }, 2500);
    }
  }

  function renderSkeletons(grid) {
    grid.innerHTML = Array.from({ length: 8 }, (_, i) => `
      <div class="skeleton-card" style="animation-delay:${i * 60}ms">
        <div class="sk-tile"></div>
        <div class="sk sk-line w80"></div>
        <div class="sk sk-line w60"></div>
        <div class="sk sk-line w40"></div>
      </div>`).join('');
  }

  async function loadPublicPromos() {
    const box = $('#promo-marquee');
    if (!box) return;
    let promos = [];
    try {
      promos = (await api('/api/promos/public')).promos;
    } catch (_) {}
    const mine = state.member ? state.promos : [];
    const chips = [];
    if (!state.member) {
      chips.push(`<span class="promo-pill">🎁 <b>New here?</b> Sign up & get <b>NT$100 off</b> your first order</span>`);
    }
    for (const p of [...mine.map(x => ({ ...x, mineFlag: true })), ...promos.filter(p => !mine.some(m => m.code === p.code))].slice(0, 5)) {
      chips.push(`<span class="promo-pill">${p.mineFlag ? '🎟️' : '📣'} <b>${esc(p.title)}</b> — ${esc(p.description)}</span>`);
    }
    box.innerHTML = chips.join('');
  }

  function renderChipsAndGrid(view, menu) {
    const grid = $('#menu-grid', view);
    const chipsRow = $('#chips-row', view);

    const paintGrid = cat => {
      const items = cat === 'all' ? menu.items : menu.items.filter(i => i.category === cat);
      grid.innerHTML = items.map((it, i) => `
        <article class="item-card" data-id="${it.id}" style="animation-delay:${Math.min(i * 40, 400)}ms">
          <div class="item-tile cat-${it.category}"><span>${it.emoji}</span></div>
          ${it.popular ? '<span class="popular-tag">★ Popular</span>' : ''}
          <div class="item-info">
            <span class="item-name">${esc(it.name)}</span>
            <span class="item-zh">${esc(it.name_zh)}</span>
            <p class="item-desc">${esc(it.description)}</p>
            <div class="item-foot">
              <span class="price">${NT(it.price)}</span>
              <button class="add-btn" data-add="${it.id}" aria-label="Add ${esc(it.name)} to tray">+</button>
            </div>
          </div>
        </article>`).join('');
    };

    chipsRow.addEventListener('click', e => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      $$('.chip', chipsRow).forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      paintGrid(chip.dataset.cat);
    });

    grid.addEventListener('click', e => {
      const addBtn = e.target.closest('[data-add]');
      if (addBtn) { addToCart(addBtn.dataset.add); return; }
      const card = e.target.closest('.item-card');
      if (card) openItemModal(card.dataset.id);
    });

    paintGrid('all');
  }

  function bindHomeEvents(view) {
    if (view._homeHandler) view.removeEventListener('click', view._homeHandler);
    view._homeHandler = e => {
      const goto = e.target.closest('[data-goto]');
      if (goto) { location.hash = goto.dataset.goto; return; }
      const scroll = e.target.closest('[data-scroll]');
      if (scroll) { $(scroll.dataset.scroll)?.scrollIntoView({ behavior: 'smooth' }); return; }
      if (e.target.closest('[data-action="join"]')) openSignupSheet('join');
    };
    view.addEventListener('click', view._homeHandler);
  }

  function openItemModal(id) {
    const it = findItem(id);
    if (!it) return;
    const [catIcon] = CATEGORY_LABELS[it.category] || ['', ''];
    $('#item-card').innerHTML = `
      <div class="item-modal-tile cat-${it.category}">
        <span>${it.emoji}</span>
        <span class="popular-tag" style="left:auto;right:12px;top:12px">${catIcon} ${CATEGORY_LABELS[it.category][1]}</span>
      </div>
      <div class="item-modal-body">
        <h3>${esc(it.name)}</h3>
        <div class="im-zh">${esc(it.name_zh)}</div>
        <p class="im-desc">${esc(it.description)}</p>
        <div class="im-row">
          <span class="price" style="font-size:22px">${NT(it.price)}</span>
          <div class="qty-stepper">
            <button data-im="-1" aria-label="Less">−</button>
            <b id="im-qty">1</b>
            <button data-im="1" aria-label="More">+</button>
          </div>
        </div>
        <button class="btn btn-primary btn-block btn-lg" data-im-add="${it.id}" style="margin-top:16px">
          Add to tray · <span id="im-total">${NT(it.price)}</span>
        </button>
      </div>`;
    let qty = 1;
    const qEl = $('#im-qty'), tEl = $('#im-total');
    $$('#item-card [data-im]').forEach(b => b.addEventListener('click', () => {
      qty = Math.max(1, Math.min(30, qty + Number(b.dataset.im)));
      qEl.textContent = qty;
      tEl.textContent = NT(it.price * qty);
    }));
    $('[data-im-add]', $('#item-card')).addEventListener('click', e => {
      addToCart(e.currentTarget.dataset.imAdd, qty);
      closeSheets();
    });
    openModal('#modal-item');
  }

  /* ---------- Cart ---------- */

  function openCart() {
    renderCartSheet();
    openSheet('#sheet-cart');
  }

  function renderCartSheet() {
    const body = $('#cart-body'), foot = $('#cart-foot');
    if (!state.cart.length) {
      body.innerHTML = `
        <div class="empty-state">
          <svg class="empty-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-sally"/></svg>
          <h3>Your tray is empty</h3>
          <p>Pour yourself something wonderful from the menu.</p>
          <button class="btn btn-primary" data-close-browse>Browse menu</button>
        </div>`;
      foot.innerHTML = '';
      $('[data-close-browse]', body)?.addEventListener('click', () => { closeSheets(); });
      return;
    }
    body.innerHTML = state.cart.map(l => {
      const it = findItem(l.id);
      if (!it) return '';
      return `
        <div class="cart-line">
          <div class="cart-emoji cat-${it.category}">${it.emoji}</div>
          <div class="cart-info">
            <div class="cart-name">${esc(it.name)}</div>
            <div class="cart-price">${NT(it.price)} each</div>
          </div>
          <div class="qty-stepper">
            <button data-cq="${l.id}" data-d="-1">−</button>
            <b>${l.qty}</b>
            <button data-cq="${l.id}" data-d="1">+</button>
          </div>
        </div>`;
    }).join('');
    const sub = cartSubtotal();
    foot.innerHTML = `
      <div class="totals" style="margin-bottom:12px">
        <div class="row"><span>Subtotal</span><span>${NT(sub)}</span></div>
      </div>
      <button class="btn btn-primary btn-block btn-lg" id="go-checkout">
        Continue to checkout →
      </button>`;
    $$('[data-cq]', body).forEach(b => b.addEventListener('click', () => {
      const line = state.cart.find(l => l.id === b.dataset.cq);
      setQty(b.dataset.cq, line.qty + Number(b.dataset.d));
    }));
    $('#go-checkout').addEventListener('click', () => openCheckout());
  }

  /* ---------- Signup / login ---------- */

  function openSignupSheet(mode = 'join') {
    state.signupMode = mode;
    $('#signup-title').textContent = mode === 'join' ? 'Join the Family' : 'Sign in';
    $('#signup-body').innerHTML = `
      ${mode === 'join' ? `
        <div class="signup-benefit">
          <div class="sb-icon">🎁</div>
          <div>
            <div class="sb-title">Welcome gift: NT$100 off</div>
            <div class="sb-sub">One-time treat, applied automatically to your first online order.</div>
          </div>
        </div>` : ''}
      <form id="signup-form" novalidate>
        ${mode === 'join' ? `
        <div class="field">
          <label for="su-name">Your name</label>
          <input class="input" id="su-name" autocomplete="name" placeholder="e.g. Han Shang-hao" maxlength="40" required />
        </div>` : ''}
        <div class="field">
          <label for="su-phone">Phone number</label>
          <input class="input" id="su-phone" type="tel" inputmode="tel" autocomplete="tel"
                 placeholder="09xx-xxx-xxx" maxlength="18" required />
          <span class="hint">${mode === 'join'
            ? 'Your phone number is your membership ID.'
            : 'The phone number you registered with.'}</span>
        </div>
        <div class="err-text" id="signup-err"></div>
        <button class="btn btn-primary btn-block btn-lg" type="submit" id="signup-submit">
          ${mode === 'join' ? 'Create my membership 🎉' : 'Sign in'}
        </button>
      </form>
      <p style="text-align:center;font-size:13px;color:var(--muted);margin-top:14px;font-weight:600">
        ${mode === 'join'
          ? 'Already a member? <button class="linklike" data-mode="signin" style="color:var(--brand-deep);font-weight:800;text-decoration:underline">Sign in</button>'
          : 'New here? <button class="linklike" data-mode="join" style="color:var(--brand-deep);font-weight:800;text-decoration:underline">Join & get NT$100</button>'}
      </p>`;
    $('#signup-form').addEventListener('submit', onSubmitSignup);
    $$('[data-mode]').forEach(b => b.addEventListener('click', () =>
      openSignupSheet(b.dataset.mode === 'join' ? 'join' : 'signin')));
    openSheet('#sheet-signup');
    setTimeout(() => $('#su-name, #su-phone')?.focus(), 350);
  }

  async function onSubmitSignup(e) {
    e.preventDefault();
    const errEl = $('#signup-err');
    errEl.textContent = '';
    const name = $('#su-name')?.value.trim();
    const phone = $('#su-phone').value.trim();
    if (state.signupMode === 'join' && !name) { errEl.textContent = 'Please tell us your name.'; return; }
    if (!phone.replace(/\D/g, '')) { errEl.textContent = 'Please enter your phone number.'; return; }
    const btn = $('#signup-submit');
    btn.disabled = true;
    btn.textContent = 'One moment…';
    try {
      const path = state.signupMode === 'join' ? '/api/members/register' : '/api/members/login';
      const body = state.signupMode === 'join' ? { name, phone } : { phone };
      const data = await api(path, { method: 'POST', body });
      applyAuth(data);
      closeSheets();
      if (data.isNew && state.signupMode === 'join') {
        confettiBurst();
        showWelcomeModal(data);
      } else {
        toast(`Welcome back, ${data.member.name.split(' ')[0]}!`, 'ok');
      }
      route();
      if (state.pendingCheckout) {
        state.pendingCheckout = false;
        setTimeout(() => openCheckout(), 450);
      }
    } catch (err) {
      errEl.textContent = err.message;
      btn.disabled = false;
      btn.textContent = state.signupMode === 'join' ? 'Create my membership 🎉' : 'Try again';
    }
  }

  function showWelcomeModal(data) {
    $('#success-card').innerHTML = `
      <div class="success-ring">🎉</div>
      <h3>You're family now!</h3>
      <p>Welcome to Brown's Family Cafe${data.member?.name ? ', ' + esc(data.member.name.split(' ')[0]) : ''}.
         Your <b>NT$100 welcome credit</b> is waiting in your rewards wallet.</p>
      <div class="success-order-no">🎁 NT$100 OFF YOUR FIRST ORDER</div>
      <div class="success-actions">
        <button class="btn btn-primary btn-lg btn-block" data-go-rewards>See my rewards</button>
        <button class="btn btn-ghost btn-block" data-start-order>Start an order</button>
      </div>`;
    $('[data-go-rewards]').addEventListener('click', () => { closeSheets(); location.hash = '#/rewards'; });
    $('[data-start-order]').addEventListener('click', () => {
      closeSheets();
      $('#menu-anchor')?.scrollIntoView({ behavior: 'smooth' });
    });
    openModal('#modal-success');
  }

  /* ---------- Checkout ---------- */

  function openCheckout() {
    if (!state.cart.length) { toast('Your tray is empty'); return; }
    if (!state.token) {
      state.pendingCheckout = true;
      toast('Join free to check out — takes 10 seconds ✨');
      openSignupSheet('join');
      return;
    }
    state.selectedPromo = null;
    renderCheckout();
    openSheet('#sheet-checkout');
  }

  function discountFor(promo, subtotal) {
    if (!promo || subtotal < (promo.minSpend || 0)) return 0;
    let d = promo.kind === 'amount'
      ? Math.min(promo.value, subtotal)
      : subtotal * promo.value / 100;
    if (promo.maxDiscount != null) d = Math.min(d, promo.maxDiscount);
    return Math.round(d * 100) / 100;
  }

  async function renderCheckout() {
    const body = $('#checkout-body'), foot = $('#checkout-foot');
    await refreshMe();
    const sub = cartSubtotal();
    const promos = state.promos || [];

    const promoCards = promos.length ? `
      <h4 style="margin:18px 0 10px;font-family:'Fraunces',serif;font-size:17px">🎟️ Your offers</h4>
      <div class="radio-cards" id="promo-cards">
        <label class="radio-card" data-code="">
          <input type="radio" name="promo" value="" checked />
          <div class="rc-body">
            <div class="rc-title">No promotion</div>
            <div class="rc-sub">Pay full price, keep it simple.</div>
          </div>
        </label>
        ${promos.map(p => {
          const d = discountFor(p, sub);
          const ok = d > 0;
          return `
          <label class="radio-card ${state.selectedPromo === p.code ? 'checked' : ''}" data-code="${p.code}">
            <input type="radio" name="promo" value="${esc(p.code)}" ${state.selectedPromo === p.code ? 'checked' : ''} />
            <div class="rc-body">
              <div class="rc-title">${p.source === 'welcome' ? '🎁 ' : '📣 '}${esc(p.title)}</div>
              <div class="rc-sub">${esc(p.description)}${!ok ? ` · needs min. ${NT(p.minSpend)}` : ''}${p.expiresAt ? ` · until ${esc(p.expiresAt.slice(0, 10))}` : ''}</div>
            </div>
            <span class="rc-value">${ok ? `−${NT(d)}` : '🔒'}</span>
          </label>`;
        }).join('')}
      </div>` : `
      <div style="margin-top:16px;padding:14px;border-radius:14px;background:var(--brand-soft);color:#7c5426;font-weight:600;font-size:13px">
        ${state.member?.welcomeUsed
          ? 'No active offers right now — watch this space, we surprise members from time to time 😉'
          : 'No active offers right now.'}
      </div>`;

    body.innerHTML = `
      <div class="totals">
        ${state.cart.map(l => {
          const it = findItem(l.id);
          if (!it) return '';
          return `<div class="row"><span>${it.emoji} ${esc(it.name)} × ${l.qty}</span><span>${NT(it.price * l.qty)}</span></div>`;
        }).join('')}
      </div>
      ${promoCards}
      <h4 style="margin:18px 0 10px;font-family:'Fraunces',serif;font-size:17px">🕐 Pickup time</h4>
      <select class="input" id="pickup-select">
        <option value="asap">As soon as possible (~10 min)</option>
        <option value="15min">In about 15 minutes</option>
        <option value="30min">In about 30 minutes</option>
      </select>
      <div class="field" style="margin-top:14px">
        <label for="order-note">Note for the kitchen <span style="font-weight:600">(optional)</span></label>
        <textarea class="input" id="order-note" rows="2" maxlength="200" placeholder="Less ice, no cilantro…"></textarea>
      </div>`;

    const recalcFoot = () => {
      const chosenCode = state.selectedPromo;
      const chosen = promos.find(p => p.code === chosenCode);
      const disc = discountFor(chosen, sub);
      foot.innerHTML = `
        <div class="totals" style="margin-bottom:12px">
          <div class="row"><span>Subtotal</span><span>${NT(sub)}</span></div>
          ${disc > 0 ? `<div class="row discount-line"><span>Promotion (${esc(chosen.code)})</span><span>−${NT(disc)}</span></div>` : ''}
          <div class="row grand"><span>Total</span><span>${NT(Math.max(0, sub - disc))}</span></div>
        </div>
        <button class="btn btn-primary btn-block btn-lg" id="place-order">Place order · ${NT(Math.max(0, sub - disc))}</button>`;
      $('#place-order').addEventListener('click', placeOrder, { once: true });
    };

    $('#promo-cards')?.addEventListener('change', e => {
      state.selectedPromo = e.target.value || null;
      $$('#promo-cards .radio-card').forEach(c =>
        c.classList.toggle('checked', (c.dataset.code || null) === state.selectedPromo));
      recalcFoot();
    });

    recalcFoot();
  }

  async function placeOrder() {
    const btn = $('#place-order');
    if (!btn) return;
    btn.disabled = true;
    btn.textContent = 'Sending to the kitchen…';
    try {
      const data = await api('/api/orders', {
        method: 'POST',
        body: {
          items: state.cart,
          promoCode: state.selectedPromo || undefined,
          pickup: $('#pickup-select')?.value || 'asap',
          note: $('#order-note')?.value.trim() || ''
        }
      });
      state.cart = [];
      saveCart();
      applyAuth({ ...data, token: state.token });
      closeSheets();
      confettiBurst();
      showSuccessModal(data.order);
      route();
    } catch (err) {
      toast(err.message, 'bad');
      btn.disabled = false;
      btn.textContent = 'Place order';
      if (/welcome|promotion|offer/i.test(err.message)) {
        state.selectedPromo = null;
        renderCheckout();
      }
    }
  }

  function showSuccessModal(order) {
    const eta = order.pickup === 'asap' ? '~10 minutes' : order.pickup.replace('min', ' minutes');
    $('#success-card').innerHTML = `
      <div class="success-ring">🧋</div>
      <h3>Order received!</h3>
      <p>We're firing up the espresso machine. Your order will be ready in about <b>${eta}</b>.</p>
      <div class="success-order-no">${esc(order.orderNo)}</div>
      <p style="font-size:12.5px;color:var(--muted)">Show this order number at the counter.</p>
      <div class="success-actions">
        <button class="btn btn-primary btn-block" data-track-order>Track my order</button>
      </div>`;
    $('[data-track-order]').addEventListener('click', () => {
      closeSheets();
      location.hash = '#/orders';
    });
    openModal('#modal-success');
  }

  /* ---------- Orders ---------- */

  const STATUS_FLOW = ['received', 'preparing', 'ready', 'completed'];
  const STATUS_TEXT = {
    received: 'Received', preparing: 'Preparing', ready: 'Ready for pickup',
    completed: 'Enjoy!', cancelled: 'Cancelled'
  };

  function stepperHTML(status) {
    if (status === 'cancelled') return `<div style="font-size:12.5px;color:var(--red);font-weight:700">This order was cancelled. Talk to us at the counter if this is unexpected.</div>`;
    const idx = STATUS_FLOW.indexOf(status);
    return `<div class="stepper">${STATUS_FLOW.map((s, i) => `
      ${i > 0 ? `<div class="step-bar ${i <= idx ? 'fill' : ''}"></div>` : ''}
      <div class="step-dot ${i < idx ? 'done' : i === idx ? 'now' : ''}">
        <i>${i < idx ? '✓' : ['📩', '👩‍🍳', '🔔', '😋'][i]}</i>
        <span>${STATUS_TEXT[s]}</span>
      </div>`).join('')}</div>`;
  }

  async function renderOrders() {
    stopPolling();
    const v = $('#view-orders');
    v.innerHTML = `<div class="view-head"><h2 class="section-title">Your Orders</h2><svg class="view-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-sally"/></svg></div><div id="orders-list">${Array.from({ length: 2 }, () =>
      `<div class="order-card" style="margin-bottom:12px"><div class="sk sk-line w40"></div><div class="sk sk-line w80"></div><div class="sk sk-line w60"></div></div>`).join('')}</div>`;
    if (!state.token) {
      v.innerHTML = `
        <div class="view-head"><h2 class="section-title">Your Orders</h2><svg class="view-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-sally"/></svg></div>
        <div class="empty-state">
          <svg class="empty-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-conny"/></svg>
          <h3>No orders yet</h3>
          <p>Sign in with your phone number to see your order history — or scan the cafe QR code to join.</p>
          <button class="btn btn-primary" data-open-signin>Sign in / Join</button>
        </div>`;
      $('[data-open-signin]', v).addEventListener('click', () => openSignupSheet('signin'));
      return;
    }
    try {
      const { orders } = await api('/api/orders');
      if (!orders.length) {
        v.innerHTML = `
          <div class="view-head"><h2 class="section-title">Your Orders</h2><svg class="view-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-sally"/></svg></div>
          <div class="empty-state">
            <svg class="empty-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-conny"/></svg>
            <h3>Nothing brewing yet</h3>
            <p>Your future favourite order is waiting on the menu.</p>
            <a href="#/" class="btn btn-primary">Browse the menu</a>
          </div>`;
        return;
      }
      $('#orders-list', v).innerHTML = orders.map(o => `
        <article class="order-card" style="margin-bottom:14px" data-order="${o.orderNo}">
          <div class="order-top">
            <div>
              <div class="order-no">${esc(o.orderNo)}</div>
              <div class="order-date">${esc(o.createdAt)} · ${o.pickup === 'asap' ? 'ASAP' : o.pickup.replace('min', ' min')}</div>
            </div>
            <span class="status-pill st-${o.status}">${STATUS_TEXT[o.status]}</span>
          </div>
          ${stepperHTML(o.status)}
          <div class="order-lines">
            ${o.items.map(i => `<div>${esc(i.name)} × ${i.qty}${i.options ? ` <em>(${esc(i.options)})</em>` : ''}</div>`).join('')}
            ${o.note ? `<div>📝 ${esc(o.note)}</div>` : ''}
          </div>
          <div class="order-total-row">
            <span>${o.discount > 0 ? `<span class="discount-line">−${NT(o.discount)} saved</span> · ` : ''}Total</span>
            <span>${NT(o.total)}</span>
          </div>
        </article>`).join('');

      if (orders.some(o => !['completed', 'cancelled'].includes(o.status))) startPolling();
    } catch (e) {
      toast(e.message, 'bad');
    }
  }

  let lastOrderSnapshot = '';
  function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(async () => {
      if (!location.hash.startsWith('#/orders') || !state.token) return stopPolling();
      try {
        const { orders } = await api('/api/orders');
        const snap = JSON.stringify(orders.map(o => [o.orderNo, o.status]));
        if (lastOrderSnapshot && snap !== lastOrderSnapshot) {
          renderOrders();
          toast('Order status updated ☕', 'ok');
        }
        lastOrderSnapshot = snap;
      } catch (_) {}
    }, 9000);
  }
  function stopPolling() {
    if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
  }

  /* ---------- Rewards ---------- */

  async function renderRewards() {
    const v = $('#view-rewards');
    const m = state.member;
    if (!m) {
      v.innerHTML = `
        <div class="view-head"><h2 class="section-title">Rewards</h2><svg class="view-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-conny"/></svg></div>
        <div class="empty-state">
          <svg class="empty-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-brown"/></svg>
          <h3>Perks live here</h3>
          <p>Scan the QR code on your table (or join right here) to become a member and unlock your <b>NT$100</b> welcome treat.</p>
          <button class="btn btn-primary btn-lg" data-join-now>Join & claim NT$100 🎁</button>
        </div>
        <div class="steps" style="margin-top:26px">
          <div class="step"><span class="step-n">1</span><div><b>Scan & register</b><br /><span style="font-size:13px;color:var(--ink-soft)">Use the cafe QR code — just your name and phone number.</span></div></div>
          <div class="step"><span class="step-n">2</span><div><b>Get NT$100 instantly</b><br /><span style="font-size:13px;color:var(--ink-soft)">A one-time welcome voucher lands in your wallet.</span></div></div>
          <div class="step"><span class="step-n">3</span><div><b>Order online, apply & enjoy</b><br /><span style="font-size:13px;color:var(--ink-soft)">Occasional member-only surprises appear when you order.</span></div></div>
        </div>`;
      $('[data-join-now]', v).addEventListener('click', () => openSignupSheet('join'));
      return;
    }
    await refreshMe();
    const welcomeUsed = m.welcomeUsed;
    v.innerHTML = `
      <div class="view-head"><h2 class="section-title">My Rewards</h2><svg class="view-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-conny"/></svg></div>
      <div class="member-hero">
        <div class="member-card-wrap">
          <div class="member-card">
            <div class="mc-label">Brown's Family · Member Card</div>
            <div class="mc-name">${esc(m.name)}</div>
            <div class="mc-meta">
              <span>Member since ${esc(m.memberSince?.slice(0, 10))}<br />ID · ${esc(m.phone)}</span>
              <span class="mc-chip">${welcomeUsed ? '☕ Family regular' : '🎁 NT$100 credit ready'}</span>
            </div>
            <svg class="mc-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-brown"/></svg>
          </div>
        </div>
        <div>
          <h4 style="margin-bottom:10px;font-family:'Fraunces',serif;font-size:17px">🎟️ Voucher wallet</h4>
          <div class="ticket-list">
            ${m.welcomeGranted && !welcomeUsed ? `
              <div class="ticket">
                <div class="ticket-side">NT$100<br /><small style="font-size:11px;font-weight:700">OFF</small></div>
                <div class="ticket-main">
                  <span class="ticket-badge">Welcome · one-time</span>
                  <div class="ticket-title">Welcome Gift</div>
                  <div class="ticket-desc">NT$100 off any online order. Applied automatically at your first checkout.</div>
                  <div class="ticket-exp">Valid whenever you're thirsty 💛</div>
                </div>
              </div>` : ''}
            ${m.welcomeUsed ? `
              <div class="ticket used">
                <div class="ticket-side">USED</div>
                <div class="ticket-main">
                  <div class="ticket-title">Welcome Gift — redeemed 🎉</div>
                  <div class="ticket-desc">Thanks for being part of the family. More treats coming your way…</div>
                </div>
              </div>` : ''}
            ${(state.promos || []).filter(p => p.source !== 'welcome').map(p => `
              <div class="ticket">
                <div class="ticket-side">${p.kind === 'percent' ? `${p.value}%` : `NT$${p.value}`}<br /><small style="font-size:11px;font-weight:700">OFF</small></div>
                <div class="ticket-main">
                  <span class="ticket-badge">Member exclusive</span>
                  <div class="ticket-title">${esc(p.title)}</div>
                  <div class="ticket-desc">${esc(p.description)}${p.minSpend ? ` Min spend ${NT(p.minSpend)}.` : ''}</div>
                  <div class="ticket-exp">${p.expiresAt ? `Until ${esc(p.expiresAt.slice(0, 10))}` : 'For a limited time'}</div>
                </div>
              </div>`).join('')}
            ${!(state.promos || []).length && welcomeUsed ? `
              <div class="ticket">
                <div class="ticket-side">⏰<br /><small style="font-size:11px;font-weight:700">SOON</small></div>
                <div class="ticket-main">
                  <div class="ticket-title">Nothing right now</div>
                  <div class="ticket-desc">We drop surprise vouchers for members now and then — keep ordering online to catch them.</div>
                </div>
              </div>` : ''}
          </div>
        </div>
      </div>`;
  }

  /* ---------- Account ---------- */

  function renderAccount() {
    const v = $('#view-account');
    if (!state.member) {
      v.innerHTML = `
        <div class="view-head"><h2 class="section-title">Account</h2><svg class="view-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-kitty"/></svg></div>
        <div class="empty-state">
          <svg class="empty-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-kitty"/></svg>
          <h3>You're browsing as a guest</h3>
          <p>Members order faster, earn treats, and never miss a promo.</p>
          <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
            <button class="btn btn-primary" data-acc-join>Join the family</button>
            <button class="btn btn-ghost" data-acc-signin>Sign in</button>
          </div>
        </div>`;
      $('[data-acc-join]', v).addEventListener('click', () => openSignupSheet('join'));
      $('[data-acc-signin]', v).addEventListener('click', () => openSignupSheet('signin'));
      return;
    }
    const m = state.member;
    v.innerHTML = `
      <div class="view-head"><h2 class="section-title">Account</h2><svg class="view-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-kitty"/></svg></div>
      <div class="account-panel">
        <div class="kv"><span>Name</span><b>${esc(m.name)}</b></div>
        <div class="kv"><span>Membership ID</span><b>${esc(m.phone)}</b></div>
        <div class="kv"><span>Member since</span><b>${esc(m.memberSince?.slice(0, 10))}</b></div>
        <div class="kv"><span>Welcome credit</span><b>${m.welcomeUsed ? 'Redeemed 🎉' : m.welcomeGranted ? 'NT$100 available 🎁' : '—'}</b></div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px">
          <button class="btn btn-ghost" data-edit-name>Edit name</button>
          <a class="btn btn-ghost" href="./poster.html" target="_blank" rel="noopener">▦ QR poster</a>
          <a class="btn btn-ghost" href="#/admin">Staff console</a>
          <button class="btn btn-danger" data-signout>Sign out</button>
        </div>
      </div>`;
    $('[data-signout]', v).addEventListener('click', () => signOut());
    $('[data-edit-name]', v).addEventListener('click', async () => {
      const name = prompt('Your name', m.name);
      if (!name || !name.trim()) return;
      try {
        await api('/api/me/rename', { method: 'POST', body: { name } });
        await refreshMe();
        toast('Name updated', 'ok');
        renderAccount();
      } catch (e) { toast(e.message, 'bad'); }
    });
  }

  /* ---------- Admin ---------- */

  async function renderAdmin() {
    const v = $('#view-admin');
    if (!state.adminToken) {
      v.innerHTML = `
        <div class="view-head"><h2 class="section-title">Staff Console</h2><svg class="view-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-leonard"/></svg></div>
        <div class="account-panel" style="max-width:420px">
          <p style="font-size:13.5px;color:var(--ink-soft)">Enter the staff password to manage orders, members and promotions.</p>
          <div class="field"><label for="adm-pass">Password</label>
            <input class="input" id="adm-pass" type="password" placeholder="••••••••" /></div>
          <div class="err-text" id="adm-err"></div>
          <button class="btn btn-primary btn-block" id="adm-login">Unlock console</button>
        </div>`;
      $('#adm-login').addEventListener('click', async () => {
        try {
          const d = await BfcApi.admin('/api/admin/login', { method: 'POST', adminPass: $('#adm-pass').value });
          if (d && d.ok === false) throw new Error(d.error || 'Wrong password');
          state.adminToken = $('#adm-pass').value;
          sessionStorage.setItem('bfc_admin', state.adminToken);
          BfcApi.setAdminToken(state.adminToken);
          renderAdmin();
        } catch (e) { $('#adm-err').textContent = e.message || 'Wrong password.'; }
      });
      $('#adm-pass').addEventListener('keydown', e => { if (e.key === 'Enter') $('#adm-login').click(); });
      return;
    }
    v.innerHTML = `
      <div class="view-head">
        <h2 class="section-title" style="margin-top:26px">Staff Console</h2>
        <svg class="view-char" viewBox="0 0 200 200" aria-hidden="true"><use href="#char-leonard"/></svg>
      </div>
      <div style="display:flex;justify-content:flex-end;margin:-8px 0 10px">
        <button class="btn btn-ghost" id="adm-out">Lock</button>
      </div>
      <div class="admin-wrap">
        <div class="stat-grid" id="adm-stats"></div>
        <div class="admin-panel"><h3>Live orders</h3><div class="table-scroll" id="adm-orders"></div></div>
        <div class="admin-panel"><h3>Create a member promotion</h3>
          <div class="form-grid">
            <div class="field"><label>Code</label><input class="input" id="np-code" placeholder="SPRING50" /></div>
            <div class="field"><label>Title</label><input class="input" id="np-title" placeholder="Spring Special" /></div>
            <div class="field"><label>Type</label><select class="input" id="np-kind">
              <option value="amount">NT$ off</option><option value="percent">% off</option></select></div>
            <div class="field"><label>Value</label><input class="input" id="np-value" type="number" min="1" placeholder="50" /></div>
            <div class="field"><label>Min spend (NT$)</label><input class="input" id="np-min" type="number" min="0" value="0" /></div>
            <div class="field"><label>Max discount (%, optional)</label><input class="input" id="np-max" type="number" min="1" placeholder="150" /></div>
            <div class="field"><label>Starts (YYYY-MM-DD)</label><input class="input" id="np-start" placeholder="2026-09-01" /></div>
            <div class="field"><label>Expires (YYYY-MM-DD)</label><input class="input" id="np-exp" placeholder="2026-09-30" /></div>
          </div>
          <div class="field"><label>Description shown to members</label><input class="input" id="np-desc" placeholder="A little spring sunshine in your cup." /></div>
          <div class="err-text" id="np-err"></div>
          <button class="btn btn-primary" id="np-create">Launch promotion 🚀</button>
        </div>
        <div class="admin-panel"><h3>Promotions</h3><div class="table-scroll" id="adm-promos"></div></div>
        <div class="admin-panel"><h3>Members</h3><div class="table-scroll" id="adm-members"></div></div>
      </div>`;
    $('#adm-out').addEventListener('click', () => {
      state.adminToken = ''; sessionStorage.removeItem('bfc_admin');
      BfcApi.setAdminToken(null);
      renderAdmin();
    });
    BfcApi.setAdminToken(state.adminToken);
    const admApi = (path, opt = {}) => BfcApi.admin(path, opt);

    const loadAll = async () => {
      try {
        const [stats, orders, promos, members] = await Promise.all([
          admApi('/api/admin/stats'), admApi('/api/admin/orders'),
          admApi('/api/admin/promos'), admApi('/api/admin/members')
        ]);
        $('#adm-stats').innerHTML = [
          ['Members', stats.members], ['Orders', stats.orders],
          ['Revenue', NT(stats.revenue)], ['Welcome used', stats.welcomesUsed],
          ['Welcome pending', stats.welcomesOpen]
        ].map(([k, val]) => `<div class="stat-tile"><small>${k}</small><b>${val}</b></div>`).join('');

        $('#adm-orders').innerHTML = orders.orders.length ? `
          <table class="admin-table"><thead><tr>
            <th>Order</th><th>Member</th><th>Items</th><th>Total</th><th>Placed</th><th>Status</th>
          </tr></thead><tbody>
          ${orders.orders.map(o => `
            <tr>
              <td><b>${esc(o.orderNo)}</b><br /><small style="color:var(--muted)">${esc(o.memberName)}</small></td>
              <td>${esc(o.memberPhone)}</td>
              <td>${o.items.map(i => `${i.qty}× ${esc(i.name)}`).join('<br />')}</td>
              <td>${o.discount > 0 ? `<s style="opacity:.55">${NT(o.subtotal)}</s> ` : ''}<b>${NT(o.total)}</b></td>
              <td style="white-space:nowrap">${esc(o.createdAt)}</td>
              <td><select class="select-status" data-order="${o.orderNo}">
                ${['received', 'preparing', 'ready', 'completed', 'cancelled'].map(s =>
                  `<option value="${s}" ${s === o.status ? 'selected' : ''}>${STATUS_TEXT[s]}</option>`).join('')}
              </select></td>
            </tr>`).join('')}
          </tbody></table>` : '<p style="color:var(--muted)">No orders yet.</p>';

        $('#adm-promos').innerHTML = `
          <table class="admin-table"><thead><tr>
            <th>Code</th><th>Title</th><th>Discount</th><th>Window</th><th>Redemptions</th><th>Active</th><th></th>
          </tr></thead><tbody>
          ${promos.promos.map(p => `
            <tr>
              <td><b>${esc(p.code)}</b>${p.isWelcome ? '<br /><small style="color:var(--gold)">system</small>' : ''}</td>
              <td>${esc(p.title)}</td>
              <td>${p.kind === 'percent' ? `${p.value}%` : NT(p.value)}${p.minSpend ? ` <small>(min ${NT(p.minSpend)})</small>` : ''}</td>
              <td style="white-space:nowrap"><small>${esc(p.startsAt?.slice(0, 10) || '—')} → ${esc(p.expiresAt?.slice(0, 10) || '—')}</small></td>
              <td>${p.redemptions}</td>
              <td>${p.isWelcome ? '<span style="color:var(--muted)">always on</span>' : `
                <label class="toggle-switch"><input type="checkbox" data-toggle="${p.id}" ${p.active ? 'checked' : ''} /><i></i></label>`}
              </td>
              <td>${p.isWelcome ? '' : `<button class="icon-btn" data-del="${p.id}" title="Delete" style="width:32px;height:32px">🗑</button>`}</td>
            </tr>`).join('')}
          </tbody></table>`;

        $('#adm-members').innerHTML = `
          <table class="admin-table"><thead><tr>
            <th>#</th><th>Name</th><th>Phone</th><th>Since</th><th>Welcome</th><th>Orders</th><th>Spent</th>
          </tr></thead><tbody>
          ${members.members.map(mm => `
            <tr>
              <td>${mm.id}</td><td><b>${esc(mm.name)}</b></td><td>${esc(mm.phone)}</td>
              <td>${esc(mm.memberSince.slice(0, 10))}</td>
              <td>${mm.welcomeUsed ? '✅ used' : mm.welcomeGranted ? '🎁 ready' : '—'}</td>
              <td>${mm.orderCount}</td><td>${NT(mm.spent)}</td>
            </tr>`).join('')}
          </tbody></table>`;

        $$('select.select-status').forEach(sel => sel.addEventListener('change', async () => {
          try {
            await admApi(`/api/admin/orders/${sel.dataset.order}`, {
              method: 'PATCH', body: { status: sel.value }
            });
            toast(`Order ${sel.dataset.order} → ${sel.value}`, 'ok');
          } catch (e) { toast(e.message, 'bad'); }
        }));
        $$('[data-toggle]').forEach(t => t.addEventListener('change', async () => {
          try {
            await admApi(`/api/admin/promos/${t.dataset.toggle}`, {
              method: 'PATCH', body: { active: t.checked }
            });
            toast(t.checked ? 'Promotion activated' : 'Promotion paused', 'ok');
          } catch (e) { toast(e.message, 'bad'); t.checked = !t.checked; }
        }));
        $$('[data-del]').forEach(d => d.addEventListener('click', async () => {
          if (!confirm('Delete this promotion?')) return;
          try {
            await admApi(`/api/admin/promos/${d.dataset.del}`, { method: 'DELETE' });
            toast('Deleted', 'ok'); loadAll();
          } catch (e) { toast(e.message, 'bad'); }
        }));
      } catch (e) {
        if (/Unauthorized/i.test(e.message)) {
          state.adminToken = ''; sessionStorage.removeItem('bfc_admin'); renderAdmin();
        } else toast(e.message, 'bad');
      }
    };
    loadAll();

    $('#np-create').addEventListener('click', async () => {
      const body = {
        code: $('#np-code').value.trim(),
        title: $('#np-title').value.trim(),
        kind: $('#np-kind').value,
        value: Number($('#np-value').value),
        minSpend: Number($('#np-min').value) || 0,
        maxDiscount: $('#np-max').value ? Number($('#np-max').value) : undefined,
        startsAt: $('#np-start').value.trim() || undefined,
        expiresAt: $('#np-exp').value.trim() || undefined,
        description: $('#np-desc').value.trim()
      };
      try {
        await admApi('/api/admin/promos', { method: 'POST', body });
        toast('Promotion launched 🚀 Members see it at their next order.', 'ok');
        ['np-code', 'np-title', 'np-value', 'np-max', 'np-start', 'np-exp', 'np-desc'].forEach(id => $('#' + id).value = '');
        loadAll();
      } catch (e) { $('#np-err').textContent = e.message; }
    });
  }

  /* ---------- Router ---------- */

  const VIEWS = {
    '#/': { el: '#view-home', nav: 'home', render: renderHome },
    '#/rewards': { el: '#view-rewards', nav: 'rewards', render: renderRewards },
    '#/orders': { el: '#view-orders', nav: 'orders', render: renderOrders },
    '#/account': { el: '#view-account', nav: 'account', render: renderAccount },
    '#/admin': { el: '#view-admin', nav: null, render: renderAdmin }
  };

  function route() {
    stopPolling();
    const key = VIEWS[location.hash] ? location.hash : '#/';
    const cfg = VIEWS[key];
    Object.entries(VIEWS).forEach(([k, v]) => { $(v.el).hidden = k !== key; });
    $$('#bottom-nav a').forEach(a => a.classList.toggle('active', a.dataset.nav === cfg.nav));
    window.scrollTo({ top: 0 });
    Promise.resolve(cfg.render()).catch(e => { if (e) toast(e.message, 'bad'); });
  }

  addEventListener('hashchange', route);
  $('#btn-cart').addEventListener('click', openCart);
  $('#btn-poster').addEventListener('click', () => window.open('./poster.html', '_blank'));

  BfcApi.setToken(state.token);
  BfcApi.onAuthExpired = () => { if (state.token) signOut(true); };
  BfcApi.onModeDetected = mode => {
    const badge = $('#mode-badge');
    if (!badge) return;
    badge.hidden = false;
    if (mode === 'local') {
      badge.classList.remove('live');
      badge.textContent = 'Demo · saved on this device';
    } else {
      badge.classList.add('live');
      badge.textContent = 'Live kitchen';
    }
  };

  installPattern();
  BfcApi.detect();
  route();
  updateCartBadge();
})();
