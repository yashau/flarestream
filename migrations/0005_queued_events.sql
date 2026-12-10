-- New event kind 'queued': a play that started an uncached download on TorBox. Counted per
-- addon per hour for the per-person cap (src/worker/routes/play.ts) and shown in stats.
-- SQLite can't change a CHECK constraint in place, so the table is rebuilt (same columns,
-- ids kept, indexes from 0001 and 0002 recreated). Nothing references events.
CREATE TABLE events_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  addon_id TEXT NOT NULL REFERENCES addons (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('manifest', 'search', 'play', 'error', 'queued')),
  at TEXT NOT NULL,
  media_type TEXT,
  imdb_id TEXT,
  title TEXT,
  season INTEGER,
  episode INTEGER,
  -- play / queued: release name; error: message; search: result count
  detail TEXT
);

INSERT INTO events_new (id, addon_id, kind, at, media_type, imdb_id, title, season, episode, detail)
SELECT id, addon_id, kind, at, media_type, imdb_id, title, season, episode, detail FROM events;

DROP TABLE events;
ALTER TABLE events_new RENAME TO events;

CREATE INDEX events_addon_at ON events (addon_id, at);
CREATE INDEX events_addon_kind_at ON events (addon_id, kind, at);
CREATE INDEX events_at ON events (at);
