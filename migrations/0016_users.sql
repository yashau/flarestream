-- Multi-user (src/worker/auth/users.ts, src/worker/db/user-store.ts).
-- users: the guest list. Cloudflare Access only proves an email; a person gets in only when
-- that email has an enabled row here. email is stored lowercase (and compared NOCASE); it is
-- NULL only for the unclaimed bootstrap admin below.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT COLLATE NOCASE UNIQUE,
  nickname TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
  disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- The bootstrap admin owns everything that existed before this migration. Its email is not
-- known here: the first permitted human sign-in claims the row (sets its email), see
-- claimBootstrap in src/worker/db/user-store.ts.
INSERT INTO users (id, email, nickname, role, disabled, created_at, updated_at)
VALUES ('bootstrap', NULL, 'Owner', 'admin', 0,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- Owners. SQLite cannot add a REFERENCES column with a non-NULL default while foreign keys
-- are on (D1 always has them on), so the columns are plain and the triggers below keep them
-- pointing at a real user. Existing rows are backfilled to the bootstrap admin by the default;
-- the Worker always writes the owner explicitly.
ALTER TABLE addons ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT 'bootstrap';
ALTER TABLE templates ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT 'bootstrap';
ALTER TABLE debrid_accounts ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT 'bootstrap';
CREATE INDEX addons_owner ON addons (owner_user_id);
CREATE INDEX templates_owner ON templates (owner_user_id);
CREATE INDEX debrid_accounts_owner ON debrid_accounts (owner_user_id);

-- The template a new user starts with (a copy of it); at most one is meant to be set.
ALTER TABLE templates ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1));

-- Which (admin-owned) debrid accounts a user may use for their addons without seeing them.
-- Checked at request time on /u/*: revoking a grant stops the addons that use the account.
CREATE TABLE user_debrid_grants (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES debrid_accounts (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, account_id)
) WITHOUT ROWID;
CREATE INDEX user_debrid_grants_account ON user_debrid_grants (account_id);

-- Owner integrity in place of a foreign key.
CREATE TRIGGER addons_owner_insert BEFORE INSERT ON addons
WHEN NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.owner_user_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: addons.owner_user_id');
END;
CREATE TRIGGER addons_owner_update BEFORE UPDATE OF owner_user_id ON addons
WHEN NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.owner_user_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: addons.owner_user_id');
END;
CREATE TRIGGER templates_owner_insert BEFORE INSERT ON templates
WHEN NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.owner_user_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: templates.owner_user_id');
END;
CREATE TRIGGER templates_owner_update BEFORE UPDATE OF owner_user_id ON templates
WHEN NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.owner_user_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: templates.owner_user_id');
END;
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
-- A user is deleted only after everything they own (deleteUserCascade does it in order).
CREATE TRIGGER users_delete_owned BEFORE DELETE ON users
WHEN EXISTS (SELECT 1 FROM addons WHERE owner_user_id = OLD.id)
  OR EXISTS (SELECT 1 FROM templates WHERE owner_user_id = OLD.id)
  OR EXISTS (SELECT 1 FROM debrid_accounts WHERE owner_user_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: user still owns rows');
END;

-- There is always an enabled admin: the last one cannot be deleted, demoted or disabled
-- (the API refuses first with a 409; these make it hold for concurrent requests too).
CREATE TRIGGER users_last_admin_delete BEFORE DELETE ON users
WHEN OLD.role = 'admin' AND OLD.disabled = 0
  AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin' AND disabled = 0 AND id <> OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'last admin: cannot remove the only enabled admin');
END;
CREATE TRIGGER users_last_admin_update BEFORE UPDATE OF role, disabled ON users
WHEN OLD.role = 'admin' AND OLD.disabled = 0 AND (NEW.role <> 'admin' OR NEW.disabled <> 0)
  AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin' AND disabled = 0 AND id <> OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'last admin: cannot remove the only enabled admin');
END;
