-- FlareStream initial schema. Timestamps are ISO-8601 UTC strings.

CREATE TABLE debrid_accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('torbox', 'realdebrid')),
  -- AES-GCM ciphertext (base64, iv-prefixed) of the API key; see src/worker/lib/crypto.ts
  api_key_enc TEXT NOT NULL,
  key_hint TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  filters TEXT NOT NULL, -- JSON FilterProfile
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE addons (
  id TEXT PRIMARY KEY,
  -- secret path token used in /u/<token>/...; unique and unguessable
  token TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  recipient TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  debrid_account_id TEXT NOT NULL REFERENCES debrid_accounts (id),
  template_id TEXT, -- informational; may reference a builtin preset id
  filters TEXT NOT NULL, -- JSON FilterProfile
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  addon_id TEXT NOT NULL REFERENCES addons (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('manifest', 'search', 'play', 'error')),
  at TEXT NOT NULL,
  media_type TEXT,
  imdb_id TEXT,
  title TEXT,
  season INTEGER,
  episode INTEGER,
  -- play: release name; error: message; search: result count
  detail TEXT
);

CREATE INDEX events_addon_at ON events (addon_id, at);
CREATE INDEX events_addon_kind_at ON events (addon_id, kind, at);
