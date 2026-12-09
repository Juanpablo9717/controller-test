-- Only pre-aggregated daily counts. No IPs, no IDs, no MACs, no user agents.
-- Apply: npx wrangler d1 execute controller-test-stats --remote --file=schema.sql
CREATE TABLE IF NOT EXISTS visits (day TEXT, country TEXT, n INTEGER DEFAULT 0, PRIMARY KEY (day, country));
CREATE TABLE IF NOT EXISTS agg (
  day TEXT, model TEXT, conn TEXT, result TEXT, browser TEXT, os TEXT, country TEXT,
  n INTEGER DEFAULT 0, drift INTEGER DEFAULT 0, drift_sum REAL DEFAULT 0, clone INTEGER DEFAULT 0,
  PRIMARY KEY (day, model, conn, result, browser, os, country)
);
