// Classification: CONFIDENTIAL
// SUMWON Wholesale front end. Plain JS, no build step.

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n, cur = '') => (n == null ? '' : `${cur ? cur + ' ' : ''}${Number(n).toFixed(2)}`);
const num = (n) => Number(n || 0).toLocaleString('en-GB');

const S = {
  me: null, view: 'catalogue',
  filters: { q: '', brand: [], category: [], gender: [], size: [], sort: 'units' },
  page: 1, result: null, open: null, basket: {}, orders: null, admin: null, busy: false,
};

// ---- API ------------------------------------------------------------------------
async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: opts.body && !(typeof opts.body === 'string') ? { 'Content-Type': 'application/json' } : opts.headers,
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
    credentials: 'same-origin',
  });
  if (opts.raw) return res;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/login') { S.me = null; render(); }
  if (!res.ok) { const e = new Error(data.error || 'Request failed'); e.details = data.details; throw e; }
  return data;
}

function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 4000); }

// ---- basket (kept in this browser, per account) ---------------------------------
const basketKey = () => `sw_basket_${S.me?.account.account_id}`;
function loadBasket() { try { S.basket = JSON.parse(localStorage.getItem(basketKey()) || '{}'); } catch { S.basket = {}; } }
function saveBasket() { try { localStorage.setItem(basketKey(), JSON.stringify(S.basket)); } catch { /* storage blocked */ } }
const basketLines = () => Object.entries(S.basket).flatMap(([skc, b]) => Object.entries(b.sizes).filter(([, q]) => q > 0).map(([size, qty]) => ({ skc, size, qty })));
const basketUnits = () => basketLines().reduce((a, l) => a + l.qty, 0);

// ---- images: try the large image, fall back to the thumbnail, then a blank tile --
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img.tagName !== 'IMG') return;
  if (img.dataset.fallback && img.src !== img.dataset.fallback) { img.src = img.dataset.fallback; img.removeAttribute('data-fallback'); }
  else img.style.visibility = 'hidden';
}, true);
const img = (p, large) => `<img loading="lazy" alt="${esc(p.title)}" src="${esc(large ? p.image_url_large : p.image_url)}" ${large ? `data-fallback="${esc(p.image_url)}"` : ''}>`;

function stockPill(units) {
  if (!units) return '<span class="pill bad">Sold out</span>';
  if (units < 50) return '<span class="pill warn">Low stock</span>';
  return '<span class="pill ok">In stock</span>';
}

// ---- views ------------------------------------------------------------------------
function loginView(error = '') {
  return `<div class="login wrap"><form class="lbox" id="loginForm">
    <div class="logo">SUMWON<small>WHOLESALE</small></div>
    <h1>Clearance<br>catalogue</h1>
    <p>Sign in to see your range, live stock and build an order.</p>
    <label class="field">Email<input id="email" type="email" autocomplete="username" required></label>
    <label class="field">Password<input id="password" type="password" autocomplete="current-password" required></label>
    ${error ? `<div class="err" role="alert">${esc(error)}</div>` : ''}
    <button class="btn solid" style="background:var(--inv-fg);color:var(--inv-bg);border-color:var(--inv-fg)">Sign in</button>
    <div class="cls" style="opacity:.6">Confidential · For approved wholesale partners</div>
  </form></div>`;
}

function topbar() {
  const a = S.me.account;
  const tabs = [['catalogue', 'Catalogue'], ['order', 'Order sheet'], ['orders', 'My orders']].concat(a.role === 'admin' ? [['admin', 'Admin']] : []);
  const loaded = S.me.loaded_at ? new Date(S.me.loaded_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
  return `<header class="top"><div class="wrap top-in">
    <div class="logo">SUMWON<small>WHOLESALE</small></div>
    <nav class="nav">${tabs.map(([v, l]) => `<button data-view="${v}" aria-current="${S.view === v}">${l}</button>`).join('')}</nav>
    <div class="spacer"></div>
    <div class="sync"><span class="dot"></span>Stock as of ${esc(S.me.snapshot_dt || '…')} · loaded ${loaded}</div>
    <button class="acct" id="logout">${esc(a.company || a.email)} · Sign out</button>
    <button class="bag" data-view="order">Order · ${num(basketUnits())} units</button>
  </div></header>
  <div class="banner wrap"><span class="cls">Confidential · Clearance range</span><span>${a.role === 'admin' ? 'Admin view: all brands' : 'Your range: ' + esc(S.me.brands.join(', '))}</span></div>`;
}

function facet(title, key, list) {
  if (!list?.length) return '';
  return `<div><h3>${title}</h3><div class="facet-list">${list.map((f) => `<label class="chk"><input type="checkbox" data-f="${key}" value="${esc(f.value)}" ${S.filters[key].includes(f.value) ? 'checked' : ''}><span>${esc(f.value)}</span><em>${num(f.n)}</em></label>`).join('')}</div></div>`;
}

function catalogueView() {
  const r = S.result;
  if (!r) return `<main class="wrap page"><p>Loading the catalogue…</p></main>`;
  const pages = Math.max(1, Math.ceil(r.total / r.pageSize));
  return `<main class="wrap cat ${S.busy ? 'loading' : ''}">
    <aside class="rail">
      <div class="full"><input class="search" id="q" type="search" placeholder="Search SKC, SPU, style or colour" value="${esc(S.filters.q)}"></div>
      ${facet('Brand', 'brand', r.facets.brand)}
      ${facet('Gender', 'gender', r.facets.gender)}
      ${facet('Category', 'category', r.facets.category)}
      ${facet('Size in stock', 'size', r.facets.size)}
    </aside>
    <section style="min-width:0">
      <div class="head"><div><h1>Clearance</h1><p>${num(r.total)} of ${num(r.visibleTotal)} SKCs</p></div>
        <select id="sort" aria-label="Sort">
          ${[['units', 'Most stock'], ['newest', 'Newest'], ['rrp_asc', 'RRP low to high'], ['rrp_desc', 'RRP high to low']].map(([v, l]) => `<option value="${v}" ${S.filters.sort === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></div>
      ${r.items.length ? `<div class="grid">${r.items.map(card).join('')}</div>` : '<div class="empty">No SKCs match these filters. Clear a filter to see more.</div>'}
      ${pages > 1 ? `<div class="pager"><button class="btn" data-page="${r.page - 1}" ${r.page <= 1 ? 'disabled' : ''}>Previous</button><span>Page ${r.page} of ${num(pages)}</span><button class="btn" data-page="${r.page + 1}" ${r.page >= pages ? 'disabled' : ''}>Next</button></div>` : ''}
    </section></main>`;
}

function card(p) {
  const inBasket = S.basket[p.skc] ? ' · in order' : '';
  return `<button class="card" data-open="${esc(p.skc)}">
    <div class="img">${img(p)}${stockPill(p.total_units)}</div>
    <div class="brand">${esc(p.brand)}${inBasket}</div>
    <div class="name title2">${esc(p.title)}</div>
    <div class="meta"><span>${esc(p.colour)} · ${esc(p.skc)}</span></div>
    <div class="meta"><span>${p.price ? `WSP <b>${money(p.price.wsp, p.price.currency)}</b>` : 'WSP on request'}</span><span>RRP ${money(p.rrp, S.me.rrp_currency)}</span><span>${num(p.total_units)} units</span></div>
  </button>`;
}

function drawerView() {
  const p = S.open;
  if (!p) return '';
  const b = S.basket[p.skc]?.sizes || {};
  return `<div class="scrim" id="scrim"></div><aside class="drawer" role="dialog" aria-label="${esc(p.title)}">
    <div class="dhead"><div><div class="brand">${esc(p.brand)}</div><h2>${esc(p.title)}</h2></div><button class="x" id="close" aria-label="Close">×</button></div>
    <div class="img dimg" style="aspect-ratio:3/4">${img(p, true)}${stockPill(p.total_units)}</div>
    <div class="facts">
      <div><span>SKC</span>${esc(p.skc)}</div><div><span>SPU</span>${esc(p.spu)}</div>
      <div><span>Colour</span>${esc(p.colour)}</div><div><span>Category</span>${esc(p.category)} · ${esc(p.gender)}</div>
      <div><span>Wholesale price</span><b>${p.price ? money(p.price.wsp, p.price.currency) : 'On request'}</b></div><div><span>RRP</span>${money(p.rrp, S.me.rrp_currency)}</div>
      ${p.fabric ? `<div><span>Fabric</span>${esc(p.fabric)}</div>` : ''}<div><span>Stock as of</span>${esc(p.snapshot_dt)}</div>
    </div>
    <div class="matrix-wrap"><table><thead><tr><th class="l">Size</th>${p.sizes.map((s) => `<th>${esc(s.size)}</th>`).join('')}</tr></thead><tbody>
      <tr><td class="l">Available</td>${p.sizes.map((s) => `<td>${num(s.units)}</td>`).join('')}</tr>
      <tr><td class="l">Order qty</td>${p.sizes.map((s, i) => `<td><input class="qty" id="qty-${i}" type="number" min="0" max="${s.units}" step="1" inputmode="numeric" value="${b[s.size] || ''}" ${s.units ? '' : 'disabled'} data-size="${esc(s.size)}" aria-label="Quantity ${esc(s.size)}"></td>`).join('')}</tr>
    </tbody></table></div>
    <div class="dfoot"><div><span class="cls" style="color:var(--muted)">Line total</span><br><b id="lt"></b></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="fillAll">Take all stock</button><button class="btn solid" id="add">${S.basket[p.skc] ? 'Update order' : 'Add to order'}</button></div></div>
  </aside>`;
}

function orderView() {
  const lines = basketLines();
  const skcs = Object.keys(S.basket).filter((k) => lines.some((l) => l.skc === k));
  const units = basketUnits();
  const priced = skcs.every((k) => S.basket[k].price);
  const value = skcs.reduce((a, k) => a + (S.basket[k].price ? S.basket[k].price.wsp * Object.values(S.basket[k].sizes).reduce((x, y) => x + y, 0) : 0), 0);
  const cur = skcs.map((k) => S.basket[k].price?.currency).find(Boolean) || '';
  return `<main class="wrap page">
    <div class="ph"><div><div class="cls" style="color:var(--muted)">Order sheet · Draft</div><h1>${esc(S.me.account.company || S.me.account.email)}</h1></div>
      <div class="acts"><button class="btn" id="clearBasket" ${skcs.length ? '' : 'disabled'}>Clear</button><button class="btn" id="xlsx" ${skcs.length ? '' : 'disabled'}>Download order sheet (.xlsx)</button><button class="btn solid" id="submit" ${skcs.length ? '' : 'disabled'}>Submit order</button></div></div>
    <div class="stats"><div class="stat"><b>${num(skcs.length)}</b><span>SKCs</span></div><div class="stat"><b>${num(units)}</b><span>Units</span></div><div class="stat"><b>${priced && skcs.length ? money(value, cur) : '–'}</b><span>${priced ? 'Order value at WSP' : 'Some prices on request'}</span></div></div>
    ${skcs.length ? `<div class="tbl"><table><thead><tr><th></th><th class="l">SKC</th><th class="l">Brand</th><th class="l">Style</th><th class="l">Sizes</th><th>Units</th><th>WSP</th><th>Total</th><th></th></tr></thead><tbody>
      ${skcs.map((k) => { const b = S.basket[k]; const u = Object.values(b.sizes).reduce((x, y) => x + y, 0); return `<tr>
        <td><div class="thumb">${img(b)}</div></td><td class="l">${esc(k)}</td><td class="l">${esc(b.brand)}</td><td class="l">${esc(b.title)}<br><small style="color:var(--muted)">${esc(b.colour)}</small></td>
        <td class="l">${Object.entries(b.sizes).filter(([, q]) => q).map(([s, q]) => `${esc(s)}: ${q}`).join(' · ')}</td>
        <td><b>${num(u)}</b></td><td>${b.price ? money(b.price.wsp, b.price.currency) : 'On request'}</td><td><b>${b.price ? money(u * b.price.wsp) : '–'}</b></td>
        <td><button class="chip" data-open="${esc(k)}">Edit</button></td></tr>`; }).join('')}
    </tbody></table></div>
    <label class="field">Notes for the wholesale team<textarea id="notes" rows="3" maxlength="2000"></textarea></label>`
    : '<div class="note">Your order sheet is empty. Open a product in the catalogue, enter quantities per size and choose Add to order.</div>'}
    <div class="note">Quantities are checked against the latest stock when you download or submit. Your draft is saved in this browser only.</div>
  </main>`;
}

function ordersView() {
  const list = S.orders;
  return `<main class="wrap page">
    <div class="ph"><div><div class="cls" style="color:var(--muted)">Submitted</div><h1>Orders</h1></div></div>
    ${!list ? '<p>Loading…</p>' : !list.length ? '<div class="note">No orders yet.</div>' : `<div class="tbl"><table><thead><tr><th class="l">Reference</th><th class="l">Account</th><th class="l">Date</th><th>SKC lines</th><th>Units</th><th>Value</th><th class="l">Status</th><th></th></tr></thead><tbody>
      ${list.map((o) => `<tr><td class="l"><b>${esc(o.order_id)}</b></td><td class="l">${esc(o.company)}</td><td class="l">${new Date(o.created_at?.value || o.created_at).toLocaleString('en-GB')}</td><td>${num(o.line_count)}</td><td>${num(o.total_units)}</td><td>${Number(o.total_value) ? money(o.total_value, o.currency) : 'On request'}</td><td class="l"><span class="pill warn">${esc(o.status)}</span></td><td><button class="chip" data-sheet="${esc(o.order_id)}">Download</button></td></tr>`).join('')}
    </tbody></table></div>`}
  </main>`;
}

function adminView() {
  const d = S.admin;
  if (!d) return '<main class="wrap page"><p>Loading…</p></main>';
  const st = d.status;
  return `<main class="wrap page">
    <div class="ph"><div><div class="cls" style="color:var(--muted)">Admin</div><h1>Accounts and data</h1></div><div class="acts"><button class="btn" id="reload">Reload stock now</button></div></div>
    <div class="stats"><div class="stat"><b>${num(st.skcs)}</b><span>Clearance SKCs</span></div><div class="stat"><b>${num(st.units)}</b><span>Units available</span></div><div class="stat"><b>${num(st.priced_skcs)}</b><span>SKCs with a price</span></div><div class="stat"><b>${esc(st.snapshot_dt)}</b><span>Stock snapshot</span></div></div>
    ${d.created ? `<div class="note">Account created for <b>${esc(d.created.email)}</b>. Temporary password: <span class="secret">${esc(d.created.temporary_password)}</span>. It is shown once. Share it through Teams or Outlook, not in the same message as the link.</div>` : ''}
    <h2 class="sec">Buyer access</h2>
    <div class="tbl"><table><thead><tr><th class="l">Account</th><th class="l">Region</th><th class="l">Brands visible (click to switch)</th><th>SKCs</th><th>Price list</th><th class="l">Status</th><th></th></tr></thead><tbody>
      ${d.accounts.map((a) => `<tr><td class="l"><b>${esc(a.company)}</b><br><small style="color:var(--muted)">${esc(a.email)} · ${esc(a.role)}</small></td><td class="l">${esc(a.region)}</td>
        <td class="l">${a.role === 'admin' ? 'All brands' : `<div class="chips">${d.brands.map((b) => `<button class="chip ${a.brands.includes(b) ? 'on' : ''}" data-acc="${esc(a.account_id)}" data-brand="${esc(b)}">${esc(b)}</button>`).join('')}</div>`}</td>
        <td>${num(a.visible_skcs)}</td><td>${esc(a.price_list)}</td>
        <td class="l">${a.active ? '<span class="pill ok">Active</span>' : '<span class="pill bad">Disabled</span>'}</td>
        <td><button class="chip" data-toggle="${esc(a.account_id)}" data-active="${a.active}">${a.active ? 'Disable' : 'Enable'}</button> <button class="chip" data-reset="${esc(a.account_id)}">Reset password</button></td></tr>`).join('')}
    </tbody></table></div>
    <h2 class="sec">Invite a buyer</h2>
    <form id="newAcc" class="form-grid">
      <label class="field">Company<input id="na-company" required></label>
      <label class="field">Email<input id="na-email" type="email" required></label>
      <label class="field">Region<input id="na-region"></label>
      <label class="field">Price list<input id="na-pl" value="default"></label>
      <label class="field">Role<select id="na-role"><option value="buyer">Buyer</option><option value="admin">Admin</option></select></label>
      <button class="btn solid">Create account</button>
    </form>
    <h2 class="sec">Wholesale prices</h2>
    <form id="prices" class="form-grid">
      <label class="field">CSV file (columns: skc, wsp, optional currency)<input id="pl-file" type="file" accept=".csv,text/csv" required></label>
      <label class="field">Price list<input id="pl-name" value="default"></label>
      <label class="field">Currency if not in file<input id="pl-cur" placeholder="GBP" maxlength="3"></label>
      <button class="btn solid">Upload prices</button>
    </form>
    <div class="acts" style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn" id="template">Download price template (.csv)</button></div>
    <div class="note">The template lists every clearance SKC with its brand, style, RRP and stock, plus any price already loaded. Fill in the <b>wsp</b> column, leave it blank for SKCs you do not want to price, and upload it back. Uploading replaces the whole price list. SKCs without a price show "WSP on request" to buyers.</div>
  </main>`;
}

function render() {
  const app = $('#app');
  if (!S.me) { app.innerHTML = loginView(S.loginError); return; }
  const body = { catalogue: catalogueView, order: orderView, orders: ordersView, admin: adminView }[S.view] || catalogueView;
  app.innerHTML = topbar() + body() + drawerView() + '<footer class="foot wrap"><span>s u m w o n &nbsp; s t u d i o s</span><span>confidential</span></footer>';
  if (S.open) updateLineTotal();
}

// ---- data loading -------------------------------------------------------------------
async function loadCatalogue() {
  S.busy = true; render();
  const p = new URLSearchParams({ page: S.page, sort: S.filters.sort });
  if (S.filters.q) p.set('q', S.filters.q);
  for (const k of ['brand', 'category', 'gender', 'size']) if (S.filters[k].length) p.set(k, S.filters[k].join(','));
  try { S.result = await api(`/api/catalogue?${p}`); } catch (e) { toast(e.message); }
  S.busy = false; render();
}

async function openProduct(skc) {
  try { S.open = await api(`/api/products/${encodeURIComponent(skc)}`); render(); } catch (e) { toast(e.message); }
}

async function loadAdmin(extra = {}) {
  const [acc, status] = await Promise.all([api('/api/admin/accounts'), api('/api/admin/status')]);
  S.admin = { ...acc, status, ...extra };
  render();
}

async function go(view) {
  S.view = view; S.open = null; render(); window.scrollTo(0, 0);
  if (view === 'catalogue' && !S.result) loadCatalogue();
  if (view === 'orders') { S.orders = null; render(); S.orders = (await api('/api/orders')).orders; render(); }
  if (view === 'admin') loadAdmin();
}

function updateLineTotal() {
  const p = S.open; const el = $('#lt'); if (!p || !el) return;
  const u = [...document.querySelectorAll('.qty')].reduce((a, i) => a + Math.min(Number(i.max), Math.max(0, parseInt(i.value, 10) || 0)), 0);
  el.textContent = `${num(u)} units${p.price ? ' · ' + money(u * p.price.wsp, p.price.currency) : ''}`;
}

async function downloadSheet(path, body, filename) {
  const res = await api(path, { method: body ? 'POST' : 'GET', body, raw: true });
  if (!res.ok) { const d = await res.json().catch(() => ({})); throw Object.assign(new Error(d.error || 'Download failed'), { details: d.details }); }
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const showProblems = (e) => toast(e.details?.length ? `${e.message} ${e.details.slice(0, 3).join(' ')}${e.details.length > 3 ? ' …' : ''}` : e.message);

// ---- events ----------------------------------------------------------------------------
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.target.id === 'loginForm') {
    try {
      await api('/api/login', { method: 'POST', body: { email: $('#email').value, password: $('#password').value } });
      S.loginError = ''; await boot();
    } catch (err) { S.loginError = err.message; render(); }
  }
  if (e.target.id === 'newAcc') {
    try {
      const created = await api('/api/admin/accounts', { method: 'POST', body: { company: $('#na-company').value, email: $('#na-email').value, region: $('#na-region').value, price_list: $('#na-pl').value, role: $('#na-role').value, brands: [] } });
      await loadAdmin({ created }); toast('Account created. Now choose the brands it can see.');
    } catch (err) { toast(err.message); }
  }
  if (e.target.id === 'prices') {
    try {
      const text = await $('#pl-file').files[0].text();
      const q = new URLSearchParams({ price_list: $('#pl-name').value || 'default', currency: $('#pl-cur').value });
      const r = await api(`/api/admin/price-list?${q}`, { method: 'POST', body: text, headers: { 'Content-Type': 'text/csv' } });
      toast(`Uploaded ${num(r.rows)} prices (${num(r.matched)} match clearance SKCs). ${num(r.skipped)} rows had no price and were skipped.`); S.result = null; loadAdmin();
    } catch (err) { toast(err.message); }
  }
});

document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, #scrim');
  if (!t) return;
  try {
    if (t.dataset.view) return await go(t.dataset.view);
    if (t.id === 'logout') { await api('/api/logout', { method: 'POST' }); S.me = null; S.result = null; return render(); }
    if (t.dataset.open) return await openProduct(t.dataset.open);
    if (t.id === 'close' || t.id === 'scrim') { S.open = null; return render(); }
    if (t.dataset.page) { S.page = Number(t.dataset.page); window.scrollTo(0, 0); return await loadCatalogue(); }
    if (t.id === 'fillAll') { document.querySelectorAll('.qty:not(:disabled)').forEach((i) => (i.value = i.max)); return updateLineTotal(); }
    if (t.id === 'add') {
      const p = S.open; const sizes = {};
      document.querySelectorAll('.qty').forEach((i) => { const v = Math.min(Number(i.max), Math.max(0, parseInt(i.value, 10) || 0)); if (v) sizes[i.dataset.size] = v; });
      if (Object.keys(sizes).length) { S.basket[p.skc] = { sizes, brand: p.brand, title: p.title, colour: p.colour, image_url: p.image_url, price: p.price }; toast(`Added ${p.skc} to your order sheet`); }
      else { delete S.basket[p.skc]; toast('Removed from your order sheet'); }
      saveBasket(); S.open = null; return render();
    }
    if (t.id === 'clearBasket') { S.basket = {}; saveBasket(); return render(); }
    if (t.id === 'xlsx') { await downloadSheet('/api/order-sheet', { lines: basketLines() }, `SUMWON-order-${new Date().toISOString().slice(0, 10)}.xlsx`); return toast('Order sheet downloaded'); }
    if (t.id === 'submit') {
      t.disabled = true;
      const r = await api('/api/orders', { method: 'POST', body: { lines: basketLines(), notes: $('#notes')?.value || '' } });
      S.basket = {}; saveBasket(); toast(`Order ${r.order_id} submitted. The wholesale team will confirm it.`); return await go('orders');
    }
    if (t.dataset.sheet) return await downloadSheet(`/api/orders/${encodeURIComponent(t.dataset.sheet)}/sheet`, null, `${t.dataset.sheet}.xlsx`);
    if (t.dataset.acc) {
      const a = S.admin.accounts.find((x) => x.account_id === t.dataset.acc);
      const brands = a.brands.includes(t.dataset.brand) ? a.brands.filter((b) => b !== t.dataset.brand) : [...a.brands, t.dataset.brand];
      await api(`/api/admin/accounts/${encodeURIComponent(a.account_id)}`, { method: 'PATCH', body: { brands } });
      return await loadAdmin();
    }
    if (t.dataset.toggle) { await api(`/api/admin/accounts/${encodeURIComponent(t.dataset.toggle)}`, { method: 'PATCH', body: { active: t.dataset.active !== 'true' } }); return await loadAdmin(); }
    if (t.dataset.reset) {
      const r = await api(`/api/admin/accounts/${encodeURIComponent(t.dataset.reset)}`, { method: 'PATCH', body: { reset_password: true } });
      const a = S.admin.accounts.find((x) => x.account_id === t.dataset.reset);
      return await loadAdmin({ created: { email: a.email, temporary_password: r.temporary_password } });
    }
    if (t.id === 'template') { const pl = $('#pl-name')?.value || 'default'; await downloadSheet(`/api/admin/price-template?price_list=${encodeURIComponent(pl)}`, null, `wholesale-prices-${pl}.csv`); return toast('Price template downloaded'); }
    if (t.id === 'reload') { await api('/api/admin/reload', { method: 'POST' }); S.me = await api('/api/me'); S.result = null; toast('Stock reloaded'); return await loadAdmin(); }
  } catch (err) { t.disabled = false; showProblems(err); }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.f) { const list = S.filters[t.dataset.f]; t.checked ? list.push(t.value) : list.splice(list.indexOf(t.value), 1); S.page = 1; loadCatalogue(); }
  if (t.id === 'sort') { S.filters.sort = t.value; S.page = 1; loadCatalogue(); }
});

let searchTimer;
document.addEventListener('input', (e) => {
  if (e.target.id === 'q') {
    S.filters.q = e.target.value; clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => { S.page = 1; await loadCatalogue(); const q = $('#q'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 300);
  }
  if (e.target.classList.contains('qty')) updateLineTotal();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.open) { S.open = null; render(); } });

async function boot() {
  try { S.me = await api('/api/me'); } catch { S.me = null; }
  if (S.me) { loadBasket(); S.view = 'catalogue'; await loadCatalogue(); } else render();
}
boot();
