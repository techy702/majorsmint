-- 2026-12-07: "Enter date or mint mark" updates (owner). They are recorded in the scans table with kind 'refine'
-- and do not count toward the scan limits (they have their own limit of 10 per 24 hours).
-- Apply once:  npx wrangler d1 execute vision-coin --remote --file migrations-0004-scan-kind.sql
ALTER TABLE scans ADD COLUMN kind TEXT NOT NULL DEFAULT 'scan';
