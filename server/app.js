// Classification: CONFIDENTIAL
// HTTP API and static front end.

import express from 'express';
import cookieSession from 'cookie-session';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { buildOrderSheet } from './ordersheet.js';
import { fileURLToPath } from 'node:url';

export function createApp({ store, catalogue, config, reloadCatalogue }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));
  app.use(express.text({ type: 'text/csv', limit: '20mb' }));
  app.use(cookieSession({
    name: 'sw_session',
    keys: [config.sessionSecret],
    maxAge: 12 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: config.secureCookies,
  }));
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https://img.ltwebstatic.com; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    });
    next();
  });

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // ---- auth --------------------------------------------------------------------
  const attempts = new Map(); // ip -> { n, until }
  const publicAccount = (a) => ({
    account_id: a.account_id, email: a.email, company: a.company, contact_name: a.contact_name,
    region: a.region, role: a.role, brands: a.brands || [], price_list: a.price_list || 'default', active: a.active,
  });

  const requireAuth = wrap(async (req, res, next) => {
    const id = req.session?.accountId;
    const account = id && (await store.getAccount(id));
    if (!account || !account.active) {
      req.session = null;
      return res.status(401).json({ error: 'Please sign in.' });
    }
    req.account = account;
    next();
  });
  const requireAdmin = (req, res, next) =>
    req.account.role === 'admin' ? next() : res.status(403).json({ error: 'Only admins can do this.' });

  app.post('/api/login', wrap(async (req, res) => {
    const ip = req.ip;
    const a = attempts.get(ip);
    if (a && a.n >= 10 && a.until > Date.now()) {
      return res.status(429).json({ error: 'Too many sign-in attempts. Try again in 15 minutes.' });
    }
    const { email = '', password = '' } = req.body || {};
    const account = await store.findAccountByEmail(String(email).trim());
    const ok = account && account.active && (await bcrypt.compare(String(password), account.password_hash));
    if (!ok) {
      attempts.set(ip, { n: (a && a.until > Date.now() ? a.n : 0) + 1, until: Date.now() + 15 * 60 * 1000 });
      return res.status(401).json({ error: 'That email and password do not match an active account.' });
    }
    attempts.delete(ip);
    req.session = { accountId: account.account_id };
    res.json({ account: publicAccount(account) });
  }));

  app.post('/api/logout', (req, res) => { req.session = null; res.json({ ok: true }); });

  app.get('/api/me', requireAuth, (req, res) => {
    res.json({
      account: publicAccount(req.account),
      brands: catalogue.allowedBrands(req.account),
      snapshot_dt: catalogue.snapshotDt,
      loaded_at: catalogue.loadedAt,
      rrp_currency: config.rrpCurrency,
    });
  });

  // ---- catalogue -----------------------------------------------------------------
  app.get('/api/catalogue', requireAuth, (req, res) => {
    res.json(catalogue.search(req.account, req.query));
  });

  app.get('/api/products/:skc', requireAuth, (req, res) => {
    const p = catalogue.get(req.account, req.params.skc);
    if (!p) return res.status(404).json({ error: 'This product is not in your range.' });
    res.json(catalogue.detail(req.account, p));
  });

  // ---- orders --------------------------------------------------------------------
  // Turns [{skc,size,qty}] into priced lines checked against the account's range and current stock.
  function priceLines(account, raw) {
    if (!Array.isArray(raw) || !raw.length) throw httpError(400, 'The order has no lines.');
    const merged = new Map();
    for (const l of raw) {
      const qty = Number(l.qty);
      if (!Number.isInteger(qty) || qty < 0) throw httpError(400, `Quantity for ${l.skc} ${l.size} must be a whole number.`);
      if (!qty) continue;
      const key = `${l.skc}|${l.size}`;
      merged.set(key, { skc: String(l.skc), size: String(l.size), qty: (merged.get(key)?.qty || 0) + qty });
    }
    const lines = [];
    const problems = [];
    const currencies = new Set();
    for (const l of merged.values()) {
      const p = catalogue.get(account, l.skc);
      if (!p) { problems.push(`${l.skc} is no longer in your range.`); continue; }
      const s = p.sizes.find((x) => x.size === l.size);
      if (!s) { problems.push(`${l.skc} has no size ${l.size}.`); continue; }
      if (l.qty > s.units) { problems.push(`${l.skc} size ${l.size}: ${l.qty} ordered, ${s.units} available.`); continue; }
      const price = catalogue.priceFor(account, l.skc);
      if (price) currencies.add(price.currency);
      lines.push({ skc: l.skc, sku_code: s.sku_code, size: l.size, qty: l.qty, unit_price: price ? price.wsp : null });
    }
    if (problems.length) throw httpError(409, 'Some quantities need changing.', problems);
    if (!lines.length) throw httpError(400, 'The order has no lines.');
    if (currencies.size > 1) throw httpError(409, 'This order mixes price list currencies. Ask the wholesale team to check your price list.');
    const totalUnits = lines.reduce((a, l) => a + l.qty, 0);
    const priced = lines.every((l) => l.unit_price != null);
    return {
      lines,
      currency: [...currencies][0] || '',
      total_units: totalUnits,
      total_value: priced ? round2(lines.reduce((a, l) => a + l.qty * l.unit_price, 0)) : 0,
    };
  }

  app.post('/api/orders/check', requireAuth, (req, res) => {
    res.json(priceLines(req.account, req.body?.lines));
  });

  app.post('/api/orders', requireAuth, wrap(async (req, res) => {
    const priced = priceLines(req.account, req.body?.lines);
    const order = {
      order_id: `WS-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      account_id: req.account.account_id,
      company: req.account.company || req.account.email,
      notes: String(req.body?.notes || '').slice(0, 2000),
      snapshot_dt: catalogue.snapshotDt,
      ...priced,
    };
    await store.createOrder(order);
    res.status(201).json({ order_id: order.order_id, ...priced });
  }));

  app.get('/api/orders', requireAuth, wrap(async (req, res) => {
    const accountId = req.account.role === 'admin' ? req.query.account_id || '' : req.account.account_id;
    res.json({ orders: await store.listOrders({ accountId }) });
  }));

  async function sendSheet(res, order, account) {
    const buf = await buildOrderSheet({ order, account, catalogue, rrpCurrency: config.rrpCurrency });
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${order.order_id}.xlsx"`,
    });
    res.send(Buffer.from(buf));
  }

  // Draft order sheet straight from the basket. Nothing is saved.
  app.post('/api/order-sheet', requireAuth, wrap(async (req, res) => {
    const priced = priceLines(req.account, req.body?.lines);
    await sendSheet(res, { order_id: `DRAFT-${new Date().toISOString().slice(0, 10)}`, status: 'Draft', ...priced }, req.account);
  }));

  app.get('/api/orders/:id/sheet', requireAuth, wrap(async (req, res) => {
    const order = await store.getOrder(req.params.id);
    if (!order || (req.account.role !== 'admin' && order.account_id !== req.account.account_id)) {
      return res.status(404).json({ error: 'Order not found.' });
    }
    const owner = (await store.getAccount(order.account_id)) || req.account;
    const plain = { ...order, created_at: order.created_at?.value || order.created_at, snapshot_dt: order.snapshot_dt?.value || order.snapshot_dt,
      lines: order.lines.map((l) => ({ ...l, unit_price: l.unit_price == null ? null : Number(l.unit_price) })) };
    await sendSheet(res, plain, owner);
  }));

  // ---- admin ---------------------------------------------------------------------
  app.get('/api/admin/accounts', requireAuth, requireAdmin, wrap(async (req, res) => {
    const accounts = await store.listAccounts();
    res.json({
      accounts: accounts.map((a) => ({ ...publicAccount(a), visible_skcs: catalogue.visibleTo(a).length })),
      brands: catalogue.allowedBrands({ role: 'admin' }),
    });
  }));

  app.post('/api/admin/accounts', requireAuth, requireAdmin, wrap(async (req, res) => {
    const b = req.body || {};
    const email = String(b.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw httpError(400, 'Enter a valid email address.');
    if (await store.findAccountByEmail(email)) throw httpError(409, 'An account with this email already exists.');
    const role = b.role === 'admin' ? 'admin' : 'buyer';
    const tempPassword = crypto.randomBytes(9).toString('base64url');
    await store.createAccount({
      account_id: `acc_${crypto.randomUUID()}`,
      email,
      company: String(b.company || '').slice(0, 200),
      contact_name: String(b.contact_name || '').slice(0, 200),
      region: String(b.region || '').slice(0, 100),
      role,
      brands: role === 'admin' ? [] : (Array.isArray(b.brands) ? b.brands.map(String) : []),
      price_list: String(b.price_list || 'default'),
      password_hash: await bcrypt.hash(tempPassword, 12),
    });
    // Shown once to the admin, who passes it to the buyer through an approved channel.
    res.status(201).json({ email, temporary_password: tempPassword });
  }));

  app.patch('/api/admin/accounts/:id', requireAuth, requireAdmin, wrap(async (req, res) => {
    const b = req.body || {};
    const patch = {};
    if (Array.isArray(b.brands)) patch.brands = b.brands.map(String);
    if (typeof b.active === 'boolean') patch.active = b.active;
    for (const k of ['company', 'contact_name', 'region', 'price_list']) if (typeof b[k] === 'string') patch[k] = b[k].slice(0, 200);
    let tempPassword;
    if (b.reset_password) {
      tempPassword = crypto.randomBytes(9).toString('base64url');
      patch.password_hash = await bcrypt.hash(tempPassword, 12);
    }
    await store.updateAccount(req.params.id, patch);
    res.json({ ok: true, ...(tempPassword ? { temporary_password: tempPassword } : {}) });
  }));

  // CSV body: header row with skc, wsp and optionally currency. ?price_list=default&currency=GBP
  app.post('/api/admin/price-list', requireAuth, requireAdmin, wrap(async (req, res) => {
    const priceList = String(req.query.price_list || 'default');
    const defaultCurrency = String(req.query.currency || '').toUpperCase();
    const rows = parseCsv(String(req.body || ''));
    if (!rows.length) throw httpError(400, 'The CSV is empty.');
    const out = [];
    const bad = [];
    let skipped = 0;
    rows.forEach((r, i) => {
      const skc = (r.skc || '').trim();
      if (skc && !String(r.wsp ?? '').trim()) { skipped++; return; } // blank price in the template: leave unpriced
      const wsp = Number(String(r.wsp || '').replace(/[^0-9.]/g, ''));
      const currency = (r.currency || defaultCurrency).trim().toUpperCase();
      if (!skc || !(wsp > 0) || !/^[A-Z]{3}$/.test(currency)) bad.push(i + 2);
      else out.push({ skc, wsp, currency });
    });
    if (bad.length) throw httpError(400, `Rows with a missing SKC, price or currency: ${bad.slice(0, 20).join(', ')}${bad.length > 20 ? '…' : ''}`);
    await store.replacePriceList(priceList, out);
    await reloadCatalogue();
    res.json({ price_list: priceList, rows: out.length, skipped, matched: out.filter((r) => catalogue.bySkc.has(r.skc)).length });
  }));

  app.post('/api/admin/reload', requireAuth, requireAdmin, wrap(async (req, res) => {
    await reloadCatalogue();
    res.json({ skcs: catalogue.items.length, snapshot_dt: catalogue.snapshotDt, loaded_at: catalogue.loadedAt });
  }));

  app.get('/api/admin/status', requireAuth, requireAdmin, (req, res) => {
    const units = catalogue.items.reduce((a, p) => a + p.total_units, 0);
    const priced = catalogue.items.filter((p) => catalogue.prices.has(`default|${p.skc}`)).length;
    res.json({ skcs: catalogue.items.length, units, priced_skcs: priced, snapshot_dt: catalogue.snapshotDt, loaded_at: catalogue.loadedAt, data_source: config.dataSource });
  });

  // Price template: every clearance SKC, with the current price if one exists.
  // The team fills in `wsp` and uploads it back. Blank `wsp` rows are skipped on upload.
  app.get('/api/admin/price-template', requireAuth, requireAdmin, (req, res) => {
    const priceList = String(req.query.price_list || 'default');
    const brands = req.query.brand ? new Set(String(req.query.brand).split(',')) : null;
    const cols = ['skc', 'spu', 'brand', 'title', 'colour', 'category', 'rrp', 'units_available', 'wsp', 'currency'];
    const cell = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [cols.join(',')];
    for (const p of catalogue.items) {
      if (brands && !brands.has(p.brand)) continue;
      const price = catalogue.prices.get(`${priceList}|${p.skc}`);
      lines.push([p.skc, p.spu, p.brand, p.title, p.colour, p.category_3, p.rrp, p.total_units, price?.wsp ?? '', price?.currency ?? ''].map(cell).join(','));
    }
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="wholesale-prices-${priceList}-${catalogue.snapshotDt || 'template'}.csv"`,
    });
    res.send('﻿' + lines.join('\r\n') + '\r\n'); // BOM so Excel opens it as UTF-8
  });

  app.get('/healthz', (req, res) => res.json({ ok: true, skcs: catalogue.items.length }));

  app.use(express.static(fileURLToPath(new URL('../public/', import.meta.url)), { maxAge: '1h' }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.status) return res.status(err.status).json({ error: err.message, details: err.details });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on our side. Try again, and tell the wholesale team if it keeps happening.' });
  });

  return app;
}

function httpError(status, message, details) {
  const e = new Error(message);
  e.status = status;
  e.details = details;
  return e;
}

const round2 = (n) => Math.round(n * 100) / 100;

// Minimal CSV parser: quoted fields, commas, CRLF. Header names are lower-cased.
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v !== '')) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
