// Classification: CONFIDENTIAL
// All settings come from environment variables. See .env.example.

const env = process.env;

export const config = {
  port: Number(env.PORT || 8080),
  // 'bigquery' in production; 'fixture' runs on a local sample with in-memory accounts and orders.
  dataSource: env.DATA_SOURCE || 'bigquery',
  projectId: env.BQ_PROJECT || 'e-outrider-429108-r4',
  dataset: env.BQ_DATASET || 'wholesale',
  location: env.BQ_LOCATION || 'US',
  // How often the app re-reads wholesale.catalogue into memory (minutes).
  refreshMinutes: Number(env.CATALOGUE_REFRESH_MINUTES || 15),
  // Currency of retail_price in raw.inventory_api. Shown next to RRP. Confirm before go-live.
  rrpCurrency: env.RRP_CURRENCY || '',
  sessionSecret: env.SESSION_SECRET || '',
  secureCookies: env.NODE_ENV === 'production',
  fixtureDir: env.FIXTURE_DIR || new URL('../data/fixture/', import.meta.url).pathname,
};

if (config.dataSource === 'bigquery' && !config.sessionSecret) {
  throw new Error('SESSION_SECRET must be set (a long random string) when DATA_SOURCE=bigquery.');
}
if (!config.sessionSecret) config.sessionSecret = 'local-dev-only-secret';
