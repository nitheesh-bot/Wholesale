// Classification: CONFIDENTIAL
// Local store for development and tests: catalogue from data/fixture/catalogue.json
// (a BigQuery sample, not committed), accounts and orders kept in memory.

import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';

export class FixtureStore {
  constructor({ fixtureDir }) {
    this.dir = fixtureDir;
    this.accounts = [];
    this.orders = [];
    this.prices = [];
  }

  async seedDemoAccounts() {
    const brands = [...new Set((await this.loadCatalogue()).map((r) => r.brand))].sort();
    const hash = await bcrypt.hash('demo-password', 10);
    const now = new Date().toISOString();
    this.accounts = [
      { account_id: 'acc_admin', email: 'admin@example.com', company: 'SUMWON Wholesale Team', role: 'admin', region: 'Internal', brands: [], price_list: 'default', password_hash: hash, active: true, created_at: now },
      { account_id: 'acc_buyer_a', email: 'buyer.a@example.com', company: 'Example Retailer A', role: 'buyer', region: 'UAE', brands: brands.filter((b) => ['MISSGUIDED', 'KIZN', 'AiiRZ'].includes(b)), price_list: 'default', password_hash: hash, active: true, created_at: now },
      { account_id: 'acc_buyer_b', email: 'buyer.b@example.com', company: 'Example Retailer B', role: 'buyer', region: 'United Kingdom', brands: brands.filter((b) => ['SUMWON', 'KSTM', '11SKNDS'].includes(b)), price_list: 'default', password_hash: hash, active: true, created_at: now },
    ];
  }

  async catalogueVersion() {
    const file = path.join(this.dir, 'catalogue.json');
    return fs.existsSync(file) ? String(fs.statSync(file).mtimeMs) : '0';
  }

  async loadCatalogue() {
    const file = path.join(this.dir, 'catalogue.json');
    if (!fs.existsSync(file)) return [];
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  async loadPrices() { return this.prices; }
  async replacePriceList(priceList, rows) {
    this.prices = this.prices.filter((p) => p.price_list !== priceList).concat(rows.map((r) => ({ ...r, price_list: priceList })));
  }

  async findAccountByEmail(email) { return this.accounts.find((a) => a.email.toLowerCase() === String(email).toLowerCase()) || null; }
  async getAccount(id) { return this.accounts.find((a) => a.account_id === id) || null; }
  async listAccounts() { return this.accounts.map(({ password_hash, ...a }) => a); }
  async createAccount(a) { this.accounts.push({ ...a, active: true, created_at: new Date().toISOString() }); }
  async updateAccount(id, patch) { const a = await this.getAccount(id); if (a) Object.assign(a, patch); }

  async createOrder(o) { this.orders.unshift({ ...o, status: 'submitted', created_at: new Date().toISOString() }); }
  async listOrders({ accountId } = {}) {
    return this.orders.filter((o) => !accountId || o.account_id === accountId).map(({ lines, ...o }) => ({ ...o, line_count: lines.length }));
  }
  async getOrder(id) { return this.orders.find((o) => o.order_id === id) || null; }
}
