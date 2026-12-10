-- Library clean-up (src/worker/library-cleanup.ts).
-- library_added: every torrent FlareStream itself added to a debrid account by playback
-- (item_id = the provider's torrent id, hash = 40-char lowercase info hash). Only these rows
-- are ever removed by the clean-up; torrents the owner added are never listed here.
-- played_at is the last successful play of the hash through any addon on the account.
CREATE TABLE library_added (
  account_id TEXT NOT NULL REFERENCES debrid_accounts (id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  hash TEXT NOT NULL,
  title TEXT,
  added_at TEXT NOT NULL,
  played_at TEXT NOT NULL,
  PRIMARY KEY (account_id, item_id)
);

-- plays touch every row of a hash
CREATE INDEX library_added_hash ON library_added (account_id, hash);

-- Per-account opt-in: remove what FlareStream added after `days` days unplayed (daily cron).
-- No row = off.
CREATE TABLE library_cleanup (
  account_id TEXT PRIMARY KEY REFERENCES debrid_accounts (id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  days INTEGER NOT NULL DEFAULT 14 CHECK (days >= 1)
);
