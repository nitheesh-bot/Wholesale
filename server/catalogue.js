// Classification: CONFIDENTIAL
// In-memory catalogue index. The whole clearance catalogue (about 57,000 SKCs)
// is loaded from wholesale.catalogue every few minutes, so filtering and paging
// never hit BigQuery and cost nothing per click.

export class Catalogue {
  constructor() {
    this.items = [];
    this.bySkc = new Map();
    this.snapshotDt = null;
    this.loadedAt = null;
    this.prices = new Map(); // `${priceList}|${skc}` -> { currency, wsp }
  }

  load(rows, prices = []) {
    const items = rows.map(normalise);
    items.forEach((p) => { p._search = [p.skc, p.spu, p.title, p.brand, p.colour, p.category_3].join(' ').toLowerCase(); });
    this.items = items;
    this.bySkc = new Map(items.map((p) => [p.skc, p]));
    this.snapshotDt = items[0]?.snapshot_dt ?? null;
    this.loadedAt = new Date();
    this.prices = new Map(prices.map((r) => [`${r.price_list}|${r.skc}`, { currency: r.currency, wsp: Number(r.wsp) }]));
  }

  priceFor(account, skc) {
    const list = account.price_list || 'default';
    return this.prices.get(`${list}|${skc}`) || this.prices.get(`default|${skc}`) || null;
  }

  // Brands this account may see. Admins see all.
  allowedBrands(account) {
    const all = [...new Set(this.items.map((p) => p.brand))].sort();
    if (account.role === 'admin') return all;
    const allowed = new Set(account.brands || []);
    return all.filter((b) => allowed.has(b));
  }

  visibleTo(account) {
    if (account.role === 'admin') return this.items;
    const allowed = new Set(account.brands || []);
    return this.items.filter((p) => allowed.has(p.brand));
  }

  get(account, skc) {
    const p = this.bySkc.get(skc);
    if (!p) return null;
    if (account.role !== 'admin' && !(account.brands || []).includes(p.brand)) return null;
    return p;
  }

  search(account, query = {}) {
    const base = this.visibleTo(account);
    const multi = (v) => (v ? String(v).split(',').filter(Boolean) : []);
    const f = {
      q: (query.q || '').trim().toLowerCase(),
      brand: new Set(multi(query.brand)),
      category: new Set(multi(query.category)),
      gender: new Set(multi(query.gender)),
      size: new Set(multi(query.size)),
      minUnits: Number(query.minUnits || 0),
    };
    const terms = f.q ? f.q.split(/\s+/) : [];
    const match = (p, skip) =>
      (skip === 'brand' || !f.brand.size || f.brand.has(p.brand)) &&
      (skip === 'category' || !f.category.size || f.category.has(p.category_3)) &&
      (skip === 'gender' || !f.gender.size || f.gender.has(p.gender)) &&
      (skip === 'size' || !f.size.size || p.sizes.some((s) => f.size.has(s.size) && s.units > 0)) &&
      (!f.minUnits || p.total_units >= f.minUnits) &&
      (!terms.length || terms.every((t) => p._search.includes(t)));

    const list = base.filter((p) => match(p));
    const sorters = {
      units: (a, b) => b.total_units - a.total_units,
      newest: (a, b) => String(b.first_sale_date || '').localeCompare(String(a.first_sale_date || '')),
      rrp_asc: (a, b) => (a.rrp ?? 1e9) - (b.rrp ?? 1e9),
      rrp_desc: (a, b) => (b.rrp ?? -1) - (a.rrp ?? -1),
    };
    list.sort(sorters[query.sort] || sorters.units);

    // Facet counts ignore their own filter, so ticking a brand still shows the other brands' counts.
    const count = (key, get) => {
      const m = new Map();
      for (const p of base) if (match(p, key)) for (const v of [].concat(get(p))) m.set(v, (m.get(v) || 0) + 1);
      return [...m.entries()].map(([value, n]) => ({ value, n }));
    };
    const facets = {
      brand: count('brand', (p) => p.brand).sort((a, b) => a.value.localeCompare(b.value)),
      gender: count('gender', (p) => p.gender).sort((a, b) => b.n - a.n),
      category: count('category', (p) => p.category_3).sort((a, b) => b.n - a.n),
      size: count('size', (p) => p.sizes.filter((s) => s.units > 0).map((s) => s.size))
        .sort((a, b) => b.n - a.n).slice(0, 40),
    };

    const pageSize = Math.min(Number(query.pageSize || 48), 120);
    const page = Math.max(Number(query.page || 1), 1);
    const start = (page - 1) * pageSize;
    return {
      total: list.length,
      visibleTotal: base.length,
      page,
      pageSize,
      items: list.slice(start, start + pageSize).map((p) => this.card(account, p)),
      facets,
    };
  }

  card(account, p) {
    return {
      skc: p.skc, spu: p.spu, brand: p.brand, title: p.title, colour: p.colour,
      category: p.category_3, gender: p.gender, rrp: p.rrp,
      image_url: p.image_url, image_url_large: p.image_url_large,
      total_units: p.total_units,
      sizes_in_stock: p.sizes.filter((s) => s.units > 0).length,
      price: this.priceFor(account, p.skc),
    };
  }

  detail(account, p) {
    return { ...this.card(account, p), design_no: p.design_no, fabric: p.fabric, first_sale_date: p.first_sale_date, sizes: p.sizes, snapshot_dt: p.snapshot_dt };
  }
}

function normalise(r) {
  const val = (v) => (v && typeof v === 'object' && 'value' in v ? v.value : v); // BigQuery DATE/NUMERIC wrappers
  return {
    snapshot_dt: val(r.snapshot_dt),
    skc: r.skc,
    spu: r.spu,
    design_no: r.design_no,
    brand: r.brand,
    title: r.title,
    colour: r.colour,
    category_1: r.category_1,
    category_3: r.category_3 || r.category || 'Other',
    gender: r.gender,
    fabric: r.fabric,
    rrp: r.rrp == null ? null : Number(val(r.rrp)),
    image_url: r.image_url,
    image_url_large: r.image_url_large,
    detail_url: r.detail_url,
    first_sale_date: val(r.first_sale_date),
    total_units: Number(r.total_units || 0),
    sizes: (r.sizes || []).map((s) => ({ sku_code: s.sku_code, size: s.size || 'One size', units: Number(s.units || 0) })),
  };
}
