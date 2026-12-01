-- Classification: CONFIDENTIAL
-- SUMWON Wholesale Catalogue: one-off setup of the `wholesale` dataset.
-- Project: e-outrider-429108-r4 (location US, same as `raw`).
-- Safe to re-run: every statement is CREATE ... IF NOT EXISTS.

CREATE SCHEMA IF NOT EXISTS `e-outrider-429108-r4.wholesale`
OPTIONS (location = 'US', description = 'Wholesale e-catalogue: catalogue snapshot, buyer accounts, orders');

-- One row per SKC shown in the catalogue. Rebuilt daily by 02_refresh_catalogue.sql.
-- Sizes are nested so the app reads the whole catalogue in one scan.
CREATE TABLE IF NOT EXISTS `e-outrider-429108-r4.wholesale.catalogue` (
  snapshot_dt     DATE      NOT NULL,
  skc             STRING    NOT NULL,
  spu             STRING,
  design_no       STRING,
  brand           STRING,
  title           STRING,
  colour          STRING,
  category_1      STRING,
  category_3      STRING,
  category        STRING,
  gender          STRING,
  fabric          STRING,
  product_level   STRING,
  rrp             NUMERIC,
  image_url       STRING,
  image_url_large STRING,
  detail_url      STRING,
  first_sale_date DATE,
  total_units     INT64,
  sizes           ARRAY<STRUCT<sku_code STRING, size STRING, size_rank INT64, units INT64>>,
  refreshed_at    TIMESTAMP
)
CLUSTER BY brand, skc;

-- Optional manual overrides, one row per SKC: a better image, or hide an SKC.
-- This is the `m` in the refresh query.
CREATE TABLE IF NOT EXISTS `e-outrider-429108-r4.wholesale.skc_overrides` (
  skc        STRING NOT NULL,
  image_url  STRING,
  hidden     BOOL,
  note       STRING,
  updated_at TIMESTAMP
);

-- Wholesale prices buyers see. Loaded by the wholesale team (CSV upload in Admin).
-- price_list lets different buyers get different prices; 'default' applies to everyone.
CREATE TABLE IF NOT EXISTS `e-outrider-429108-r4.wholesale.price_list` (
  price_list STRING  NOT NULL,
  skc        STRING  NOT NULL,
  currency   STRING  NOT NULL,
  wsp        NUMERIC NOT NULL,
  updated_at TIMESTAMP
);

-- Buyer and admin logins. brands = the curated range the account can see.
CREATE TABLE IF NOT EXISTS `e-outrider-429108-r4.wholesale.accounts` (
  account_id    STRING NOT NULL,
  email         STRING NOT NULL,
  company       STRING,
  contact_name  STRING,
  region        STRING,
  role          STRING NOT NULL,          -- 'admin' or 'buyer'
  brands        ARRAY<STRING>,            -- empty for admins = all brands
  price_list    STRING,                   -- defaults to 'default'
  password_hash STRING NOT NULL,          -- bcrypt
  active        BOOL NOT NULL,
  created_at    TIMESTAMP,
  updated_at    TIMESTAMP
);

-- Submitted orders. Lines are nested; one row per order.
CREATE TABLE IF NOT EXISTS `e-outrider-429108-r4.wholesale.orders` (
  order_id     STRING NOT NULL,
  account_id   STRING NOT NULL,
  company      STRING,
  status       STRING NOT NULL,           -- 'submitted', 'confirmed', 'cancelled'
  currency     STRING,
  total_units  INT64,
  total_value  NUMERIC,
  notes        STRING,
  snapshot_dt  DATE,                      -- catalogue snapshot the order was checked against
  lines        ARRAY<STRUCT<skc STRING, sku_code STRING, size STRING, qty INT64, unit_price NUMERIC>>,
  created_at   TIMESTAMP NOT NULL
)
PARTITION BY DATE(created_at);
