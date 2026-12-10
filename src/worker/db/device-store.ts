/**
 * Devices (client IPs) that use each addon's /u/<token>/... URLs (table addon_devices,
 * migration 0017). Written by routes/devices.ts, listed by GET /api/addons/:id/devices,
 * pruned by the daily retention (scheduled.ts).
 */
import type { AddonDevice } from "@shared/api.ts";
import type { SqlDatabase } from "./d1-repo.ts";

/** One write for a device: counts to add plus what was seen last. */
export interface DeviceSighting {
  addonId: string;
  ip: string;
  /** when (ISO-8601 UTC); becomes last_seen, and first_seen of a new row */
  at: string;
  /** requests to add */
  requests: number;
  /** plays to add */
  plays: number;
  userAgent: string | null;
  country: string | null;
  city: string | null;
  asn: number | null;
  asOrg: string | null;
}

export interface DeviceStore {
  /** adds the sighting's counts (creating the row); a deleted addon is ignored */
  recordDevice(s: DeviceSighting): Promise<void>;
  /** newest first */
  listDevices(addonId: string): Promise<AddonDevice[]>;
  /** retention: deletes devices last seen before `before`; returns how many were deleted */
  deleteDevicesBefore(before: string): Promise<number>;
}

interface DeviceRow {
  ip: string;
  first_seen: string;
  last_seen: string;
  requests: number;
  plays: number;
  user_agent: string | null;
  country: string | null;
  city: string | null;
  asn: number | null;
  as_org: string | null;
}

const toDevice = (r: DeviceRow): AddonDevice => ({
  ip: r.ip,
  firstSeen: r.first_seen,
  lastSeen: r.last_seen,
  requests: r.requests,
  plays: r.plays,
  userAgent: r.user_agent,
  country: r.country,
  city: r.city,
  asn: r.asn,
  asOrg: r.as_org,
});

export class D1DeviceStore implements DeviceStore {
  readonly #db: SqlDatabase;
  constructor(db: SqlDatabase) {
    this.#db = db;
  }

  async recordDevice(s: DeviceSighting) {
    // INSERT ... SELECT ... WHERE EXISTS: an addon deleted meanwhile is skipped, not an FK error
    await this.#db
      .prepare(
        `INSERT INTO addon_devices
           (addon_id, ip, first_seen, last_seen, requests, plays, user_agent, country, city, asn, as_org)
         SELECT ?1, ?2, ?3, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
         WHERE EXISTS (SELECT 1 FROM addons WHERE id = ?1)
         ON CONFLICT (addon_id, ip) DO UPDATE SET
           last_seen = max(last_seen, excluded.last_seen),
           requests = requests + excluded.requests,
           plays = plays + excluded.plays,
           user_agent = coalesce(excluded.user_agent, user_agent),
           country = coalesce(excluded.country, country),
           city = coalesce(excluded.city, city),
           asn = coalesce(excluded.asn, asn),
           as_org = coalesce(excluded.as_org, as_org)`,
      )
      .bind(
        s.addonId,
        s.ip,
        s.at,
        s.requests,
        s.plays,
        s.userAgent,
        s.country,
        s.city,
        s.asn,
        s.asOrg,
      )
      .run();
  }

  async listDevices(addonId: string) {
    const { results } = await this.#db
      .prepare(
        `SELECT ip, first_seen, last_seen, requests, plays, user_agent, country, city, asn, as_org
         FROM addon_devices WHERE addon_id = ?1 ORDER BY last_seen DESC, ip`,
      )
      .bind(addonId)
      .all<DeviceRow>();
    return results.map(toDevice);
  }

  async deleteDevicesBefore(before: string) {
    const res = await this.#db
      .prepare("DELETE FROM addon_devices WHERE last_seen < ?1")
      .bind(before)
      .run();
    return res.meta.changes;
  }

  /** with the addon (also where foreign keys are off) */
  async deleteAddonDevices(addonId: string) {
    await this.#db.prepare("DELETE FROM addon_devices WHERE addon_id = ?1").bind(addonId).run();
  }
}

export class MemoryDeviceStore implements DeviceStore {
  /** addonId -> ip -> device */
  readonly devices = new Map<string, Map<string, AddonDevice>>();
  /** whether an addon exists (the D1 store skips sightings of deleted addons) */
  readonly #exists: (addonId: string) => boolean;
  constructor(exists: (addonId: string) => boolean = () => true) {
    this.#exists = exists;
  }

  async recordDevice(s: DeviceSighting) {
    if (!this.#exists(s.addonId)) return;
    const byIp = this.devices.get(s.addonId) ?? new Map<string, AddonDevice>();
    this.devices.set(s.addonId, byIp);
    const prev = byIp.get(s.ip);
    byIp.set(s.ip, {
      ip: s.ip,
      firstSeen: prev?.firstSeen ?? s.at,
      lastSeen: prev && prev.lastSeen > s.at ? prev.lastSeen : s.at,
      requests: (prev?.requests ?? 0) + s.requests,
      plays: (prev?.plays ?? 0) + s.plays,
      userAgent: s.userAgent ?? prev?.userAgent ?? null,
      country: s.country ?? prev?.country ?? null,
      city: s.city ?? prev?.city ?? null,
      asn: s.asn ?? prev?.asn ?? null,
      asOrg: s.asOrg ?? prev?.asOrg ?? null,
    });
  }

  async listDevices(addonId: string) {
    return [...(this.devices.get(addonId)?.values() ?? [])]
      .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen) || a.ip.localeCompare(b.ip))
      .map((d) => ({ ...d }));
  }

  async deleteDevicesBefore(before: string) {
    let deleted = 0;
    for (const byIp of this.devices.values()) {
      for (const [ip, d] of byIp) {
        if (d.lastSeen < before) {
          byIp.delete(ip);
          deleted += 1;
        }
      }
    }
    return deleted;
  }

  /** with the addon (D1 cascades) */
  deleteAddonDevices(addonId: string) {
    this.devices.delete(addonId);
  }
}
