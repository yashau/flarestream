-- Torrent sources configured for the instance (/api/sources). The Prowlarr from Worker
-- secrets and the learned hash database are implicit and have no row here.
CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  -- JSON, validated per kind by the Worker (src/shared/sources.ts); never secret
  config TEXT NOT NULL DEFAULT '{}',
  -- AES-GCM (ENCRYPTION_KEY) API key / addon URL, or NULL
  secret_enc TEXT,
  key_hint TEXT,
  -- JSON SourceLastTest of the most recent admin test search, or NULL
  last_test TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX sources_position ON sources (position, created_at);

-- Learned hashes: every matched release seen by a search, a debrid availability check or a
-- play, so later searches for the same title answer from D1 at once.
CREATE TABLE learned_hashes (
  info_hash TEXT PRIMARY KEY CHECK (length(info_hash) = 40),
  title TEXT NOT NULL,
  size_bytes INTEGER,
  seeders INTEGER,
  -- parsed release fields (for display / ranking without re-parsing)
  resolution TEXT,
  source TEXT,
  codec TEXT,
  release_group TEXT,
  -- comma list of source names that returned it
  origins TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  torbox_cached_at TEXT,
  realdebrid_cached_at TEXT,
  plays INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX learned_hashes_seen ON learned_hashes (last_seen_at);

-- What each learned hash matched. media_key: "imdb:tt0903747", "tmdb:1396", "tvdb:81189",
-- "kitsu:1". Movies: season = -1, episode = -1. Season packs: episode = -1 (one row per
-- season covered). Single episodes: both set.
CREATE TABLE learned_matches (
  media_key TEXT NOT NULL,
  season INTEGER NOT NULL,
  episode INTEGER NOT NULL,
  info_hash TEXT NOT NULL REFERENCES learned_hashes (info_hash) ON DELETE CASCADE,
  PRIMARY KEY (media_key, season, episode, info_hash)
) WITHOUT ROWID;
CREATE INDEX learned_matches_hash ON learned_matches (info_hash);
