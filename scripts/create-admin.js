// Classification: CONFIDENTIAL
// Creates the first admin account in BigQuery. Run once after 01_create_tables.sql:
//   ADMIN_EMAIL=you@sumwonstudio.com npm run create-admin
// Prints a temporary password once. Change it by resetting from the Admin page later.

import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { BigQueryStore } from '../server/store/bigquery.js';

const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
if (!email) { console.error('Set ADMIN_EMAIL.'); process.exit(1); }

const store = new BigQueryStore({
  projectId: process.env.BQ_PROJECT || 'e-outrider-429108-r4',
  dataset: process.env.BQ_DATASET || 'wholesale',
  location: process.env.BQ_LOCATION || 'US',
});

if (await store.findAccountByEmail(email)) { console.error(`${email} already has an account.`); process.exit(1); }
const password = crypto.randomBytes(12).toString('base64url');
await store.createAccount({
  account_id: `acc_${crypto.randomUUID()}`, email, company: 'SUMWON Wholesale Team', contact_name: '',
  region: 'Internal', role: 'admin', brands: [], price_list: 'default', password_hash: await bcrypt.hash(password, 12),
});
console.log(`Admin created for ${email}. Temporary password (shown once): ${password}`);
