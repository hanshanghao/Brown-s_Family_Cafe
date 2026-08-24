'use strict';

const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'browns-cafe.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  welcome_granted INTEGER NOT NULL DEFAULT 0,
  welcome_used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS menu_items (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  name_zh TEXT DEFAULT '',
  description TEXT DEFAULT '',
  price REAL NOT NULL,
  emoji TEXT DEFAULT '☕',
  popular INTEGER NOT NULL DEFAULT 0,
  available INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS promos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('amount','percent')),
  value REAL NOT NULL,
  min_spend REAL NOT NULL DEFAULT 0,
  max_discount REAL,
  starts_at TEXT,
  expires_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  is_welcome INTEGER NOT NULL DEFAULT 0,
  per_member_limit INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS redemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  promo_id INTEGER NOT NULL REFERENCES promos(id) ON DELETE CASCADE,
  order_id INTEGER,
  redeemed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT UNIQUE NOT NULL,
  member_id INTEGER NOT NULL REFERENCES members(id),
  subtotal REAL NOT NULL,
  discount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  promo_id INTEGER,
  status TEXT NOT NULL DEFAULT 'received'
    CHECK (status IN ('received','preparing','ready','completed','cancelled')),
  note TEXT DEFAULT '',
  pickup TEXT NOT NULL DEFAULT 'asap',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  name TEXT NOT NULL,
  qty INTEGER NOT NULL,
  unit_price REAL NOT NULL,
  options TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_orders_member ON orders(member_id);
CREATE INDEX IF NOT EXISTS idx_redemptions_member_promo ON redemptions(member_id, promo_id);
`);

const MENU_SEED = require('../public/js/menu-seed.js');

const insertItem = db.prepare(`
  INSERT OR IGNORE INTO menu_items (id, category, name, name_zh, description, price, emoji, popular, available, sort)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
MENU_SEED.forEach(it => insertItem.run(
  it.id, it.category, it.name, it.name_zh, it.description,
  it.price, it.emoji, it.popular, it.available, it.sort
));

db.prepare(`
  INSERT INTO promos (code, title, description, kind, value, min_spend, is_welcome)
  SELECT 'WELCOME100', 'Welcome Gift — NT$100 Off', 'A one-time NT$100 treat for joining the Brown''s Family. Auto-applies to your first online order.', 'amount', 100, 0, 1
  WHERE NOT EXISTS (SELECT 1 FROM promos WHERE code = 'WELCOME100')
`).run();

function transaction(fn) {
  return (...args) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn(...args);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) { /* already rolled back */ }
      throw err;
    }
  };
}

module.exports = db;
module.exports.transaction = transaction;
