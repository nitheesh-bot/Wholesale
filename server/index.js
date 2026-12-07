// Classification: CONFIDENTIAL
// Entry point: loads the catalogue into memory, refreshes it on a timer, starts the web server.

import { config, checkConfig } from './config.js';
import { Catalogue } from './catalogue.js';
import { createApp } from './app.js';
import { BigQueryStore } from './store/bigquery.js';
import { FixtureStore } from './store/fixture.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export async function start(overrides = {}) {
  const cfg = { ...config, ...overrides };
  checkConfig(cfg);
  const store = cfg.dataSource === 'fixture' ? new FixtureStore(cfg) : new BigQueryStore(cfg);
  if (cfg.dataSource === 'fixture') await store.seedDemoAccounts();

  const catalogue = new Catalogue();
  // Full reload on start, after a price upload and on "Reload stock now".
  // The timer only checks the table's last-modified time and reloads when the daily refresh has run,
  // so BigQuery is scanned about once a day, not every 15 minutes.
  let version = null;
  const reloadCatalogue = async () => {
    const [v, rows, prices] = await Promise.all([store.catalogueVersion(), store.loadCatalogue(), store.loadPrices()]);
    catalogue.load(rows, prices);
    version = v;
    console.log(`Catalogue loaded: ${catalogue.items.length} SKCs, snapshot ${catalogue.snapshotDt}, ${prices.length} prices`);
  };
  const reloadIfChanged = async () => { if ((await store.catalogueVersion()) !== version) await reloadCatalogue(); };
  await reloadCatalogue();
  const timer = setInterval(() => reloadIfChanged().catch((e) => console.error('Catalogue reload failed:', e.message)), cfg.refreshMinutes * 60 * 1000);
  timer.unref();

  const app = createApp({ store, catalogue, config: cfg, reloadCatalogue });
  const server = await new Promise((resolve) => { const s = app.listen(cfg.port, () => resolve(s)); });
  console.log(`SUMWON Wholesale running on http://localhost:${server.address().port} (data: ${cfg.dataSource})`);
  return { server, store, catalogue, close: () => { clearInterval(timer); server.close(); } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start().catch((e) => { console.error(e); process.exit(1); });
}
