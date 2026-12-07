# SUMWON Wholesale Catalogue

**Classification: CONFIDENTIAL**

A web catalogue for wholesale buyers, in the style of JOOR and Kingpin. Buyers sign in, see only the brands assigned to them, browse the clearance range with stock per size, and build an order sheet. The wholesale team manages accounts, brand access and prices.

## What it does

| Area | Detail |
|---|---|
| Range | Clearance SKCs with stock (`product_level = 'Clearance'`), about 57,000 SKCs |
| Stock | Usable stock per size from `raw.inventory_api`, latest daily snapshot |
| Images | `first_pic_url` from the same snapshot, upgraded to https. An entry in `wholesale.skc_overrides` takes priority |
| Buyers | Email and password login. Each account sees only its assigned brands |
| Ordering | Size grid per SKC, quantities checked against stock, .xlsx order sheet, submitted orders saved to BigQuery |
| Admin | Invite buyers, switch brands on or off per buyer, disable accounts, reset passwords, upload wholesale price lists (CSV) |

## How the data flows

```
raw.inventory_api (daily, per size)
        │  sql/02_refresh_catalogue.sql  (scheduled daily, ~0.1 GB scanned)
        ▼
wholesale.catalogue (one row per SKC, sizes nested)
        │  app checks every 15 minutes; reloads into memory only when the table has changed
        ▼
web app  ── writes ──▶ wholesale.accounts, wholesale.orders, wholesale.price_list
```

All filtering happens in the app's memory, so browsing costs nothing in BigQuery.

## Set up

1. Run `sql/01_create_tables.sql` in BigQuery (project `e-outrider-429108-r4`). It creates the `wholesale` dataset and tables.
2. Run `sql/02_refresh_catalogue.sql` once, then schedule it as a BigQuery scheduled query, daily after the `inventory_api` load.
3. Create a service account with **BigQuery Job User** on the project and **BigQuery Data Editor** on the `wholesale` dataset only, plus **Data Viewer** on `raw.inventory_api` for the scheduled query.
4. Copy `.env.example` to `.env` on the host and fill it in. Set a long random `SESSION_SECRET`.
5. Create the first admin: `ADMIN_EMAIL=<your work email> npm run create-admin`
6. Start the app: `npm ci && npm start`, or build the `Dockerfile`.

## Local development

```bash
npm install
npm run demo    # runs on a local sample (data/fixture/catalogue.json) at http://localhost:3000
npm test
```

Works the same on Windows, Mac and Linux.

The sample file holds real product and stock data, so it is in `.gitignore` and never committed. Demo logins in local mode: `admin@example.com`, `buyer.a@example.com`, `buyer.b@example.com`, password `demo-password`.

## Price lists

Upload a CSV in Admin with columns `skc`, `wsp` and optionally `currency`. Uploading replaces that whole price list. SKCs without a price show "WSP on request". Each buyer account can point at its own price list, otherwise `default` applies. No cost data is stored in this app.

## Open items

| Item | Owner |
|---|---|
| Hosting approval for the web app (new system) | Requester, via the tool request process |
| Wholesale price list for clearance SKCs | Wholesale team |
| Currency of `retail_price` in `inventory_api` (set `RRP_CURRENCY`) | Data team |
| Licence check for showing licensed brands (Baby Phat, Playboy, Everlast) to wholesale buyers | Legal / Licensing |
| Confirm full-size images load by removing `_thumbnail_220x293` from the image link | Wholesale team, on first deploy |
