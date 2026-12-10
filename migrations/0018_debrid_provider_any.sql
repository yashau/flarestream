-- Debrid accounts of any registered service (src/shared/debrid-providers.ts): the provider
-- column no longer lists the allowed ids, so a new service needs no migration. The API
-- validates the id (createAccountSchema); the column only refuses an empty one.
--
-- SQLite can't change a CHECK constraint in place, so the table is rebuilt (same columns,
-- rows, index and triggers). D1 runs a migration as one transaction with foreign keys on:
-- - addons reference debrid_accounts: deferring the check lets the table go and come back;
--   re-inserting the rows into the new table resolves every deferred reference.
-- - library_added, library_cleanup and user_debrid_grants reference it ON DELETE CASCADE,
--   which deferring does not stop: their rows are kept aside and put back.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE keep_debrid_accounts AS SELECT * FROM debrid_accounts;
CREATE TABLE keep_library_added AS SELECT * FROM library_added;
CREATE TABLE keep_library_cleanup AS SELECT * FROM library_cleanup;
CREATE TABLE keep_user_debrid_grants AS SELECT * FROM user_debrid_grants;

DROP TABLE debrid_accounts;

CREATE TABLE debrid_accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider <> ''),
  -- AES-GCM ciphertext (base64, iv-prefixed) of the API key; see src/worker/lib/crypto.ts
  api_key_enc TEXT NOT NULL,
  key_hint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  max_addons INTEGER NOT NULL DEFAULT 1 CHECK (max_addons >= 1),
  owner_user_id TEXT NOT NULL DEFAULT 'bootstrap'
);

INSERT INTO debrid_accounts
  (id, name, provider, api_key_enc, key_hint, created_at, max_addons, owner_user_id)
SELECT id, name, provider, api_key_enc, key_hint, created_at, max_addons, owner_user_id
FROM keep_debrid_accounts;

INSERT INTO library_added (account_id, item_id, hash, title, added_at, played_at)
SELECT account_id, item_id, hash, title, added_at, played_at FROM keep_library_added;
INSERT INTO library_cleanup (account_id, enabled, days)
SELECT account_id, enabled, days FROM keep_library_cleanup;
INSERT INTO user_debrid_grants (user_id, account_id, created_at)
SELECT user_id, account_id, created_at FROM keep_user_debrid_grants;

DROP TABLE keep_debrid_accounts;
DROP TABLE keep_library_added;
DROP TABLE keep_library_cleanup;
DROP TABLE keep_user_debrid_grants;

-- from 0016 (dropped with the old table)
CREATE INDEX debrid_accounts_owner ON debrid_accounts (owner_user_id);
CREATE TRIGGER debrid_accounts_owner_insert BEFORE INSERT ON debrid_accounts
WHEN NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.owner_user_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: debrid_accounts.owner_user_id');
END;
CREATE TRIGGER debrid_accounts_owner_update BEFORE UPDATE OF owner_user_id ON debrid_accounts
WHEN NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.owner_user_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: debrid_accounts.owner_user_id');
END;
