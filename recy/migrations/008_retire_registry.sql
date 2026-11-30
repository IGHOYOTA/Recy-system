DROP TABLE IF EXISTS recy.registered_products CASCADE;
DROP TABLE IF EXISTS recy.scrape_pages CASCADE;
DROP TABLE IF EXISTS recy.scrape_state CASCADE;
DROP TABLE IF EXISTS recy.source_refresh_jobs CASCADE;
DROP TABLE IF EXISTS recy.source_monitor CASCADE;
DROP TABLE IF EXISTS recy.sync_runs CASCADE;
DROP FUNCTION IF EXISTS recy.normalize_upc(text) CASCADE;