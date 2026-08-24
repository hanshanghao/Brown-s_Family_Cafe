# ☕ Brown's Family Cafe — Ordering Web App

A production-ready QR-membership + online ordering webapp for a family café.
Customers scan a table-tent QR code, register with just **name + phone number**,
and instantly receive a **one-time NT$100 welcome voucher**. After that, only
occasional staff-launched promotions appear to registered members during online
checkout.

The UI stars **Brown the bear** and friends (original hand-drawn SVG characters —
Conny, Sally, Leonard & Kitty) on a soft, see-through character wallpaper that
follows your system's light/dark theme.

## Two ways to run it

| Mode | Data lives | Best for |
|---|---|---|
| 🟡 **Demo mode (default)** — deploy `public/` to any static host (GitHub Pages, Netlify…) | The visitor's own browser (`localStorage`) | Launching instantly from GitHub; trying the full flow. Each device keeps its own members/orders, and admin changes aren't shared. |
| 🟢 **Live mode** — run the Node server below | Shared SQLite database | A real café where staff and customers see the same data. |

The app auto-detects which mode it's in (a small badge in the header shows
`Demo · saved on this device` or `Live kitchen`). No configuration needed.

## Features

| Area | What it does |
|---|---|
| 📱 QR membership | Scan → register with phone # + name. Phone number is the membership ID (TW formats auto-normalize, e.g. `0912-345-678` → `+886912345678`). Returning members sign in with phone alone. |
| 🎁 Welcome promo | Every **new** member is granted exactly one `WELCOME100` (NT$100 off). Enforced server/engine-side — cannot be redeemed twice. |
| 📣 Occasional promos | Staff create limited-time promos (% or NT$ off, min-spend, max-cap, start/expiry) in the admin console. Members see them at checkout & in their rewards wallet; one redemption per member each. |
| 🧾 Online ordering | Full menu with categories, item modals, tray/cart, pickup time, kitchen notes, live order-status tracking (received → preparing → ready → completed), order history. |
| 🛠 Staff console (`#/admin`) | Stats dashboard, live orders with status control, member list, promotion manager. |
| 🖨 QR poster | Printable poster at `/poster.html`; the QR is generated **in the browser** and always points at wherever the site is hosted. |
| 🔐 Hardening (live mode) | Server-side price/promo recomputation, session tokens, per-IP rate limiting on auth endpoints, constant-time admin token compare, transactional order writes. |

## Stack

- **Backend (optional live mode)**: Node.js ≥ 22, Express 4, built-in `node:sqlite`
- **Frontend**: dependency-free vanilla JS SPA + hand-crafted design system
  (Fraunces/Inter, warm cream/espresso palette with automatic dark mode,
  glassy translucent cards over an original character-wallpaper pattern)
- **Built-in demo backend**: `public/js/local-api.js` mirrors every API rule on
  `localStorage`, so static hosting works with zero infrastructure

## Quick start (local dev)

```bash
npm install
npm start          # → http://localhost:3000  (live mode)
```

Open the app, and open `/poster.html` to print your table QR code.

## 🚀 Launching from GitHub (GitHub Pages)

1. Push this folder to a GitHub repository (the folder name contains an
   apostrophe — prefer renaming the repo to something like `browns-family-cafe`).
2. In the repo: **Settings → Pages → Source → GitHub Actions**.
3. That's it. `.github/workflows/deploy-pages.yml` deploys `public/` on every
   push to `main`. Your site appears at
   `https://<user>.github.io/<repo>/`.
4. Open `/poster.html` there and print — the QR encodes exactly that URL.

> Demo-mode notes: data is per browser/device; the staff password is
> `browns-admin-2026`; order status auto-progresses on a timer. Switch to live
> mode whenever you want shared data.

## Configuration (live mode)

Create `.env` (optional — sensible defaults are used):

```ini
PORT=3000
SITE_URL=https://cafe.example.com        # what the QR code encodes; defaults to request origin logic below
ADMIN_PASSWORD=change-me-please          # staff console password (default: browns-admin-2026)
DATA_DIR=./data                          # SQLite database location (auto-created, gitignored)
```

> ⚠️ Set `SITE_URL` to your public domain before printing posters — the QR code
> must point customers to the deployed site.

## Deploying

Any Node host works. The SQLite DB lives in `DATA_DIR`; mount a persistent
volume there.

**Render / Railway / Fly.io**: set start command `npm start`, env vars above.

**VPS (systemd)**:

```ini
[Unit]
Description=Brown's Family Cafe
After=network.target

[Service]
WorkingDirectory=/opt/browns-cafe
ExecStart=/usr/bin/node server.js
Environment=PORT=3000
Environment=SITE_URL=https://your-domain.com
Environment=ADMIN_PASSWORD=pick-a-strong-one
Restart=always

[Install]
WantedBy=multi-user.target
```

Put nginx/Caddy in front for TLS (QR codes should be HTTPS).

## Daily workflow for staff

1. Print `/poster.html`, put it on tables/counter.
2. Watch incoming orders in `#/admin` → *Live orders*, flip status as you cook;
   customers see progress update automatically on their *Orders* tab.
3. Launch occasional promos (e.g. rainy-day 15% off, expiry end-of-month).
   They instantly appear for registered members when they place orders online.

## Project layout

```
server.js             REST API, auth, promo engine, admin, /qr.svg generator (live mode)
lib/db.js             SQLite schema, seed menu (21 items), welcome-promo seed
public/index.html     SPA shell (views, sheets, modals, character SVG symbols)
public/css/styles.css design system · light/dark themes · glass surfaces · wallpaper
public/js/menu-seed.js  shared menu seed (server + browser)
public/js/qrcodegen.js  self-contained QR encoder used by the poster
public/js/local-api.js  demo backend on localStorage (static hosting)
public/js/api.js        auto-detects live vs demo, routes requests
public/js/app.js      router, menu/cart/checkout/rewards/orders/admin logic
public/poster.html    printable scan-to-join poster (client-side QR)
public/.nojekyll      keeps GitHub Pages from processing assets
.github/workflows/deploy-pages.yml  Pages deployment (deploys public/)
data/                 runtime SQLite database (gitignored)
```

## API sketch

```
GET  /api/menu                    menu items + categories
POST /api/members/register        {name, phone} → new member or login, NT$100 grant
POST /api/members/login           {phone} → session
GET  /api/me                      member + available promos        (Bearer token)
POST /api/orders                  {items[], promoCode?, pickup?, note?}
GET  /api/orders                  history · GET /api/orders/:no    (Bearer)
POST /api/admin/login             x-admin-token gate
GET/PATCH/POST/DELETE /api/admin/{stats,orders,members,promos}
GET  /qr.svg?to=<url>             QR SVG for posters/table tents
```
