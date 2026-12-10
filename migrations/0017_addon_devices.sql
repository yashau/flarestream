-- Devices (client IPs) that use each addon's /u/<token>/... URLs (src/worker/routes/devices.ts).
-- One row per addon + IP; IPv6 addresses are stored as they arrive. `requests` is approximate
-- (writes are coalesced per device, see devices.ts); `plays` counts resolved plays.
-- user_agent is the last one seen (truncated); country / city / asn / as_org come from the
-- request's Cloudflare metadata at the last write. Rows not seen for DEVICE_RETENTION_DAYS are
-- deleted by the daily cron.
CREATE TABLE addon_devices (
  addon_id TEXT NOT NULL REFERENCES addons (id) ON DELETE CASCADE,
  ip TEXT NOT NULL,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  plays INTEGER NOT NULL DEFAULT 0,
  user_agent TEXT,
  country TEXT,
  city TEXT,
  asn INTEGER,
  as_org TEXT,
  PRIMARY KEY (addon_id, ip)
);

-- retention scans and the per-addon list ordering
CREATE INDEX addon_devices_last_seen ON addon_devices (last_seen);
