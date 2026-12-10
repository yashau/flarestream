-- The series pack each addon last played, per show: the next episode's stream list keeps that
-- torrent even when the addon's result limits would cut it (src/worker/pack-pin.ts).
-- title_id is the play URL's title id ("tt123", else "tmdb:5" / "tvdb:7"); hash is the
-- 40-char lowercase info hash. A play of a single-episode release clears the row. Rows older
-- than PACK_PIN_TTL_DAYS are ignored and deleted by the daily retention.
CREATE TABLE pack_pins (
  addon_id TEXT NOT NULL REFERENCES addons (id) ON DELETE CASCADE,
  title_id TEXT NOT NULL,
  hash TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (addon_id, title_id)
);

-- retention deletes old rows by date
CREATE INDEX pack_pins_at ON pack_pins (at);
