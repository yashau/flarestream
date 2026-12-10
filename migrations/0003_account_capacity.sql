-- How many addons may share a debrid account (its concurrent stream slots).
-- Real-Debrid is always 1; TorBox is owner-set (default 1). Enforced by the conditional
-- INSERT/UPDATE statements in src/worker/db/d1-repo.ts.
ALTER TABLE debrid_accounts ADD COLUMN max_addons INTEGER NOT NULL DEFAULT 1 CHECK (max_addons >= 1);

-- Accounts that already serve several addons keep working: start them at their current usage.
UPDATE debrid_accounts
SET max_addons = (SELECT COUNT(*) FROM addons WHERE addons.debrid_account_id = debrid_accounts.id)
WHERE (SELECT COUNT(*) FROM addons WHERE addons.debrid_account_id = debrid_accounts.id) > 1;
