// Runs against the local fixture (data/fixture/catalogue.json). Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ExcelJS from 'exceljs';
import { start } from '../server/index.js';
import { parseCsv } from '../server/app.js';

let ctx, base;
const hasFixture = fs.existsSync(new URL('../data/fixture/catalogue.json', import.meta.url));

before(async () => {
  if (!hasFixture) return;
  ctx = await start({ dataSource: 'fixture', port: 0 });
  base = `http://localhost:${ctx.server.address().port}`;
});
after(() => ctx?.close());

async function login(email) {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'demo-password' }) });
  assert.equal(r.status, 200);
  const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return (path, opts = {}) => fetch(`${base}${path}`, { ...opts, headers: { cookie, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
}

test('parseCsv handles quotes and CRLF', () => {
  assert.deepEqual(parseCsv('SKC,WSP\r\n"a,1",2.5\r\nb,3\n'), [{ skc: 'a,1', wsp: '2.5' }, { skc: 'b', wsp: '3' }]);
});

test('rejects wrong password and anonymous access', { skip: !hasFixture }, async () => {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'buyer.a@example.com', password: 'nope' }) });
  assert.equal(r.status, 401);
  assert.equal((await fetch(`${base}/api/catalogue`)).status, 401);
});

test('buyer only sees their brands, and cannot open other brands', { skip: !hasFixture }, async () => {
  const f = await login('buyer.a@example.com');
  const me = await (await f('/api/me')).json();
  const res = await (await f('/api/catalogue?pageSize=120')).json();
  assert.ok(res.visibleTotal > 0);
  assert.ok(res.items.every((p) => me.account.brands.includes(p.brand)));
  const other = ctx.catalogue.items.find((p) => !me.account.brands.includes(p.brand));
  assert.equal((await f(`/api/products/${other.skc}`)).status, 404);
  assert.equal((await f('/api/admin/accounts')).status, 403);
});

test('filters and facets work', { skip: !hasFixture }, async () => {
  const f = await login('admin@example.com');
  const all = await (await f('/api/catalogue')).json();
  const brand = all.facets.brand[0];
  const one = await (await f(`/api/catalogue?brand=${encodeURIComponent(brand.value)}`)).json();
  assert.equal(one.total, brand.n);
  assert.ok(one.facets.brand.length > 1, 'brand facet still lists other brands');
});

test('order is checked against stock, saved, and exports an xlsx', { skip: !hasFixture }, async () => {
  const f = await login('buyer.a@example.com');
  const list = await (await f('/api/catalogue')).json();
  const p = await (await f(`/api/products/${list.items[0].skc}`)).json();
  const s = p.sizes.find((x) => x.units > 0);

  const tooMany = await f('/api/orders', { method: 'POST', body: JSON.stringify({ lines: [{ skc: p.skc, size: s.size, qty: s.units + 1 }] }) });
  assert.equal(tooMany.status, 409);

  const sheet = await f('/api/order-sheet', { method: 'POST', body: JSON.stringify({ lines: [{ skc: p.skc, size: s.size, qty: 1 }] }) });
  assert.equal(sheet.status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await sheet.arrayBuffer());
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Summary', 'Order']);
  assert.equal(wb.getWorksheet('Order').getRow(2).getCell(2).value, p.skc);

  const ok = await f('/api/orders', { method: 'POST', body: JSON.stringify({ lines: [{ skc: p.skc, size: s.size, qty: 1 }] }) });
  assert.equal(ok.status, 201);
  const { order_id } = await ok.json();
  const orders = await (await f('/api/orders')).json();
  assert.equal(orders.orders[0].order_id, order_id);
  assert.equal((await f(`/api/orders/${order_id}/sheet`)).status, 200);

  const other = await login('buyer.b@example.com');
  assert.equal((await other(`/api/orders/${order_id}/sheet`)).status, 404, 'buyers cannot download other buyers’ orders');
});

test('admin uploads a price list and buyers see the price', { skip: !hasFixture }, async () => {
  const admin = await login('admin@example.com');
  const buyer = await login('buyer.a@example.com');
  const skc = (await (await buyer('/api/catalogue')).json()).items[0].skc;
  const up = await admin('/api/admin/price-list?currency=GBP', { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: `skc,wsp\n${skc},4.50\n` });
  assert.equal(up.status, 200);
  const p = await (await buyer(`/api/products/${skc}`)).json();
  assert.deepEqual(p.price, { currency: 'GBP', wsp: 4.5 });
});

test('admin creates a buyer and changes their brands', { skip: !hasFixture }, async () => {
  const admin = await login('admin@example.com');
  const r = await admin('/api/admin/accounts', { method: 'POST', body: JSON.stringify({ email: 'new@example.com', company: 'New Co' }) });
  assert.equal(r.status, 201);
  const { temporary_password } = await r.json();
  const accts = await (await admin('/api/admin/accounts')).json();
  const a = accts.accounts.find((x) => x.email === 'new@example.com');
  assert.equal(a.visible_skcs, 0);
  await admin(`/api/admin/accounts/${a.account_id}`, { method: 'PATCH', body: JSON.stringify({ brands: ['KSTM'] }) });
  const lr = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'new@example.com', password: temporary_password }) });
  assert.equal(lr.status, 200);
});

test('price template downloads, and a partly filled template uploads with blanks skipped', { skip: !hasFixture }, async () => {
  const admin = await login('admin@example.com');
  const r = await admin('/api/admin/price-template');
  assert.equal(r.status, 200);
  const text = await r.text();
  const rows = parseCsv(text);
  assert.equal(rows.length, ctx.catalogue.items.length);
  assert.deepEqual(Object.keys(rows[0]), ['skc', 'spu', 'brand', 'title', 'colour', 'category', 'rrp', 'units_available', 'wsp', 'currency']);
  const already = rows.filter((x) => x.wsp).length; // an earlier test priced one SKC; the template keeps it
  const blank = rows.filter((x) => !x.wsp);
  blank[0].wsp = '7.25'; blank[1].wsp = '3';
  const target = blank[0];
  const cell = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const csv = [Object.keys(rows[0]).join(','), ...rows.map((x) => Object.values(x).map(cell).join(','))].join('\n');
  const up = await admin('/api/admin/price-list?price_list=default&currency=USD', { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: csv });
  const body = await up.json();
  assert.equal(up.status, 200, JSON.stringify(body));
  assert.equal(body.rows, already + 2);
  assert.equal(body.skipped, rows.length - already - 2);
  const again = parseCsv(await (await admin('/api/admin/price-template')).text());
  assert.equal(again.find((x) => x.skc === target.skc).wsp, '7.25');
  assert.equal(again.find((x) => x.skc === target.skc).currency, 'USD');
});
