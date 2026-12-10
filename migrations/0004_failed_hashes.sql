-- Torrents whose playback failed on the debrid side (dead, virus, bad magnet, infringing).
-- Shared by all addons: stream lists hide a hash until `until` (ISO-8601 UTC) has passed.
-- reason is the ResolveErrorCode ('failed' or 'blocked'); see src/worker/routes/play.ts.
CREATE TABLE failed_hashes (
  hash TEXT PRIMARY KEY, -- 40-char lowercase hex info hash
  reason TEXT NOT NULL,
  until TEXT NOT NULL,
  at TEXT NOT NULL
);

-- retention deletes expired rows by date
CREATE INDEX failed_hashes_until ON failed_hashes (until);
