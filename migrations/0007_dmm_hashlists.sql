-- Debrid Media Manager hash lists, imported by the scheduled job (src/worker/sources/dmm/).
-- One row per torrent hash (first list that had it wins). title_key is the engine's
-- titleKey() of the title part of the name; the dmm source searches by it (+ year).
CREATE TABLE dmm_torrents (
  hash TEXT PRIMARY KEY NOT NULL CHECK (length(hash) = 40),
  title TEXT NOT NULL,
  size INTEGER,
  title_key TEXT NOT NULL,
  year INTEGER,
  -- unix seconds
  imported_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE INDEX dmm_torrents_title_key ON dmm_torrents (title_key, year);

-- Import cursor: one row per hash list (its file in the repo and the git blob sha seen last).
-- A list is pending while imported_sha differs from sha, so changed lists are re-read.
CREATE TABLE dmm_pages (
  id TEXT PRIMARY KEY NOT NULL,
  path TEXT NOT NULL,
  sha TEXT NOT NULL,
  imported_sha TEXT,
  imported_at INTEGER,
  entries INTEGER
) WITHOUT ROWID;

CREATE INDEX dmm_pages_pending ON dmm_pages (id) WHERE imported_sha IS NOT sha;

-- Small key/value state for the importer (last commit seen, last check time).
CREATE TABLE dmm_state (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
) WITHOUT ROWID;
