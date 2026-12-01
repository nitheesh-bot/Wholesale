// Classification: CONFIDENTIAL
// BigQuery store. Uses DML (not streaming inserts) so rows can be updated straight away.
// All queries are parameterised. Credentials come from the runtime service account
// (GOOGLE_APPLICATION_CREDENTIALS or the host's attached identity).

import { BigQuery } from '@google-cloud/bigquery';

export class BigQueryStore {
  constructor({ projectId, dataset, location }) {
    this.bq = new BigQuery({ projectId });
    this.location = location;
    this.dataset = dataset;
    this.t = (name) => `\`${projectId}.${dataset}.${name}\``;
  }

  async q(query, params = {}, types) {
    const [rows] = await this.bq.query({ query, params, types, location: this.location });
    return rows;
  }

  // ---- catalogue -------------------------------------------------------------
  // Table metadata read: free, no query. Changes when the daily refresh rebuilds the table.
  async catalogueVersion() {
    const [meta] = await this.bq.dataset(this.dataset).table('catalogue').getMetadata();
    return String(meta.lastModifiedTime);
  }

  loadCatalogue() {
    return this.q(`SELECT * EXCEPT(refreshed_at) FROM ${this.t('catalogue')}`);
  }

  loadPrices() {
    return this.q(`SELECT price_list, skc, currency, CAST(wsp AS FLOAT64) AS wsp FROM ${this.t('price_list')}`);
  }

  async replacePriceList(priceList, rows) {
    await this.q(`DELETE FROM ${this.t('price_list')} WHERE price_list = @priceList`, { priceList });
    if (!rows.length) return;
    // Insert in chunks to stay under the query size limit.
    for (let i = 0; i < rows.length; i += 5000) {
      const chunk = rows.slice(i, i + 5000);
      await this.q(
        `INSERT INTO ${this.t('price_list')} (price_list, skc, currency, wsp, updated_at)
         SELECT @priceList, r.skc, r.currency, CAST(r.wsp AS NUMERIC), CURRENT_TIMESTAMP()
         FROM UNNEST(@rows) AS r`,
        { priceList, rows: chunk.map((r) => ({ skc: r.skc, currency: r.currency, wsp: String(r.wsp) })) },
      );
    }
  }

  // ---- accounts --------------------------------------------------------------
  async findAccountByEmail(email) {
    const rows = await this.q(`SELECT * FROM ${this.t('accounts')} WHERE LOWER(email) = LOWER(@email) LIMIT 1`, { email });
    return rows[0] || null;
  }

  async getAccount(accountId) {
    const rows = await this.q(`SELECT * FROM ${this.t('accounts')} WHERE account_id = @accountId LIMIT 1`, { accountId });
    return rows[0] || null;
  }

  listAccounts() {
    return this.q(`SELECT * EXCEPT(password_hash) FROM ${this.t('accounts')} ORDER BY role, company`);
  }

  async createAccount(a) {
    await this.q(
      `INSERT INTO ${this.t('accounts')}
         (account_id, email, company, contact_name, region, role, brands, price_list, password_hash, active, created_at, updated_at)
       VALUES (@account_id, @email, @company, @contact_name, @region, @role, @brands, @price_list, @password_hash, TRUE,
               CURRENT_TIMESTAMP(), CURRENT_TIMESTAMP())`,
      a,
      { brands: ['STRING'] },
    );
  }

  async updateAccount(accountId, patch) {
    const allowed = ['company', 'contact_name', 'region', 'brands', 'price_list', 'active', 'password_hash'];
    const keys = Object.keys(patch).filter((k) => allowed.includes(k));
    if (!keys.length) return;
    await this.q(
      `UPDATE ${this.t('accounts')} SET ${keys.map((k) => `${k} = @${k}`).join(', ')}, updated_at = CURRENT_TIMESTAMP()
       WHERE account_id = @accountId`,
      { ...Object.fromEntries(keys.map((k) => [k, patch[k]])), accountId },
      patch.brands ? { brands: ['STRING'] } : undefined,
    );
  }

  // ---- orders ----------------------------------------------------------------
  async createOrder(o) {
    await this.q(
      `INSERT INTO ${this.t('orders')}
         (order_id, account_id, company, status, currency, total_units, total_value, notes, snapshot_dt, lines, created_at)
       SELECT @order_id, @account_id, @company, 'submitted', @currency, @total_units, CAST(@total_value AS NUMERIC), @notes,
              SAFE_CAST(@snapshot_dt AS DATE),
              ARRAY(SELECT AS STRUCT l.skc, l.sku_code, l.size, l.qty, SAFE_CAST(l.unit_price AS NUMERIC) FROM UNNEST(@lines) l),
              CURRENT_TIMESTAMP()`,
      {
        ...o,
        total_value: String(o.total_value),
        snapshot_dt: o.snapshot_dt || '',
        currency: o.currency || '',
        notes: o.notes || '',
        lines: o.lines.map((l) => ({ ...l, unit_price: l.unit_price == null ? '' : String(l.unit_price) })),
      },
    );
  }

  listOrders({ accountId } = {}) {
    return this.q(
      `SELECT * EXCEPT(lines), ARRAY_LENGTH(lines) AS line_count FROM ${this.t('orders')}
       WHERE (@accountId = '' OR account_id = @accountId)
       ORDER BY created_at DESC LIMIT 500`,
      { accountId: accountId || '' },
    );
  }

  async getOrder(orderId) {
    const rows = await this.q(`SELECT * FROM ${this.t('orders')} WHERE order_id = @orderId LIMIT 1`, { orderId });
    return rows[0] || null;
  }
}
