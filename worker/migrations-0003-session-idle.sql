-- 2026-12-06: per-session idle timeout (owner). Website 30 minutes, iPhone app 60 minutes.
-- Apply once:  npx wrangler d1 execute vision-coin --remote --file migrations-0003-session-idle.sql
ALTER TABLE sessions ADD COLUMN idle_minutes INTEGER NOT NULL DEFAULT 30;
