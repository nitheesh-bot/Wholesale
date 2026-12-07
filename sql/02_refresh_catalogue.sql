-- Classification: CONFIDENTIAL
-- SUMWON Wholesale Catalogue: daily refresh.
-- Rebuilds `wholesale.catalogue` from the latest daily snapshot of `raw.inventory_api`.
--
-- Scope (agreed): clearance products only, with stock > 0.
-- Stock: usable_stk_cnt per size (SKU). Image: override first, else first_pic_url.
-- Cost: the snapshot date is a script variable, so BigQuery scans only one
-- partition (about 0.1 GB). Do not replace it with a join on MAX(dt): that scans every partition.
--
-- Schedule as a BigQuery scheduled query, daily after the inventory_api load.

DECLARE snap DATE DEFAULT (
  SELECT MAX(dt) FROM `e-outrider-429108-r4.raw.inventory_api`
  WHERE dt >= DATE_SUB(CURRENT_DATE(), INTERVAL 7 DAY)
);

CREATE OR REPLACE TABLE `e-outrider-429108-r4.wholesale.catalogue`
CLUSTER BY brand, skc AS
WITH s AS (
  SELECT
    skc, sku_code, sku_size, spu, design_no, brand_nm, product_title, color,
    sku_cate_1_nm, sku_cate_2_nm, sku_cate_3_nm, fabric_type, product_level,
    retail_price, first_pic_url, detail_page_link, fisrt_sale_time,
    GREATEST(COALESCE(SAFE_CAST(usable_stk_cnt AS INT64), 0), 0) AS units
  FROM `e-outrider-429108-r4.raw.inventory_api`
  WHERE dt = snap
    AND product_level = 'Clearance'
),
agg AS (
  SELECT
    s.skc,
    ANY_VALUE(s.spu)            AS spu,
    ANY_VALUE(s.design_no)      AS design_no,
    ANY_VALUE(s.brand_nm)       AS brand,
    ANY_VALUE(s.product_title)  AS title,
    ANY_VALUE(s.color)          AS colour,
    ANY_VALUE(s.sku_cate_1_nm)  AS category_1,
    ANY_VALUE(s.sku_cate_3_nm)  AS category_3,
    ANY_VALUE(s.sku_cate_2_nm)  AS category,
    ANY_VALUE(s.fabric_type)    AS fabric,
    ANY_VALUE(s.product_level)  AS product_level,
    MAX(SAFE_CAST(s.retail_price AS NUMERIC)) AS rrp,
    ANY_VALUE(s.first_pic_url)  AS first_pic_url,
    ANY_VALUE(s.detail_page_link) AS detail_url,
    MIN(SAFE_CAST(SUBSTR(s.fisrt_sale_time, 1, 10) AS DATE)) AS first_sale_date,
    SUM(s.units) AS total_units,
    ARRAY_AGG(STRUCT(
      s.sku_code AS sku_code,
      s.sku_size AS size,
      CASE UPPER(s.sku_size)
        WHEN 'XXXS' THEN 1 WHEN 'XXS' THEN 2 WHEN 'XS' THEN 3 WHEN 'S' THEN 4 WHEN 'M' THEN 5
        WHEN 'L' THEN 6 WHEN 'XL' THEN 7 WHEN '0XL' THEN 8 WHEN '1XL' THEN 9 WHEN 'XXL' THEN 10
        WHEN '2XL' THEN 10 WHEN 'XXXL' THEN 11 WHEN '3XL' THEN 11 WHEN 'XXXXL' THEN 12 WHEN '4XL' THEN 12
        WHEN '5XL' THEN 13 WHEN '6XL' THEN 14
        ELSE 100 + COALESCE(SAFE_CAST(REGEXP_EXTRACT(s.sku_size, r'(\d+)') AS INT64), 0)
      END AS size_rank,
      s.units AS units
    ) ORDER BY s.sku_code) AS sizes
  FROM s
  GROUP BY s.skc
)
SELECT
  snap AS snapshot_dt,
  agg.skc, agg.spu, agg.design_no, agg.brand, agg.title, agg.colour,
  agg.category_1, agg.category_3, agg.category,
  CASE
    WHEN REGEXP_CONTAINS(agg.category_3, r'^(Women|Plus)\b') THEN 'Women'
    WHEN REGEXP_CONTAINS(agg.category_3, r'^Men\b') OR agg.category_1 = 'Men' THEN 'Men'
    WHEN REGEXP_CONTAINS(agg.category_3, r'^(Tween|Young|Teen|Kids|Baby|Girls|Boys)\b')
      OR agg.category_1 IN ('Kids', 'Baby') THEN 'Kids'
    ELSE 'Other'
  END AS gender,
  agg.fabric, agg.product_level, agg.rrp,
  REGEXP_REPLACE(
    COALESCE(NULLIF(m.image_url, ''), agg.first_pic_url),
    r'^http://', 'https://'
  ) AS image_url,
  -- SHEIN CDN images take a size suffix. 405x552 is sharp in the product view at about 0.1 to 0.2 MB;
  -- the full image (no suffix) is 0.4 to 1.4 MB. Checked 7 Dec 2026.
  -- The app falls back to image_url if this one fails to load.
  REGEXP_REPLACE(
    REGEXP_REPLACE(COALESCE(NULLIF(m.image_url, ''), agg.first_pic_url), r'^http://', 'https://'),
    r'(_thumbnail_\d+x\d*)?(\.[A-Za-z]+)$', r'_thumbnail_405x552\2'
  ) AS image_url_large,
  agg.detail_url,
  agg.first_sale_date,
  agg.total_units,
  ARRAY(SELECT AS STRUCT * FROM UNNEST(agg.sizes) ORDER BY size_rank, size) AS sizes,
  CURRENT_TIMESTAMP() AS refreshed_at
FROM agg
LEFT JOIN `e-outrider-429108-r4.wholesale.skc_overrides` m ON m.skc = agg.skc
WHERE agg.total_units > 0
  AND COALESCE(m.hidden, FALSE) = FALSE;
