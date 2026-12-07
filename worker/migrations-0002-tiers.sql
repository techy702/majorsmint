-- 2026-12-06: Free and Premium tiers (owner). Free: 3 scans per 24 hours. Premium: 50 per 24 hours.
-- Apply once:  npx wrangler d1 execute vision-coin --remote --file migrations-0002-tiers.sql
ALTER TABLE users ADD COLUMN tier TEXT NOT NULL DEFAULT 'free' CHECK (tier IN ('free', 'premium'));

CREATE TABLE IF NOT EXISTS scans (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at      TEXT NOT NULL                          -- ISO time of the scan
);
CREATE INDEX IF NOT EXISTS scans_user_at ON scans(user_id, at);
