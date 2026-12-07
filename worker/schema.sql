-- Majors Mint accounts. Apply with:
--   npx wrangler d1 execute vision-coin --local  --file schema.sql   (local dev)
--   npx wrangler d1 execute vision-coin --remote --file schema.sql   (Cloudflare)

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,           -- stored lowercase
  password_hash TEXT NOT NULL,                  -- PBKDF2-SHA256, base64
  password_salt TEXT NOT NULL,                  -- base64
  status        TEXT NOT NULL DEFAULT 'pending' -- pending | approved | rejected | disabled
                CHECK (status IN ('pending', 'approved', 'rejected', 'disabled')),
  is_admin      INTEGER NOT NULL DEFAULT 0,
  tier          TEXT NOT NULL DEFAULT 'free' CHECK (tier IN ('free', 'premium')),  -- set by the admin
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at    TEXT                            -- when the admin last approved/rejected/disabled
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,                  -- SHA-256 of the session token, base64
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  idle_minutes INTEGER NOT NULL DEFAULT 30   -- website 30, iPhone app 60
);

CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

-- One row per scan, for the per-account 24-hour limits (Free 3, Premium 50).
CREATE TABLE IF NOT EXISTS scans (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at      TEXT NOT NULL,
  kind    TEXT NOT NULL DEFAULT 'scan'   -- 'scan', or 'refine' (date/mint mark typed in; own limit)
);
CREATE INDEX IF NOT EXISTS scans_user_at ON scans(user_id, at);
