/**
 * Which devices (client IPs) use each addon: every request to a valid, enabled addon's
 * /u/<token>/... addon protocol URLs (manifest, catalog, meta, stream, play) is counted against
 * (addon, CF-Connecting-IP) in table addon_devices. The install page is not: it is a browser
 * visit, not a streaming device.
 * Requests without that header (not through Cloudflare) are not recorded. IPs are never logged.
 *
 * Writes never slow a request (they run in waitUntil) and are coalesced: at most one D1 upsert
 * per (addon, IP) per DEVICE_WRITE_INTERVAL_S in a datacenter.
 *   1. A per-isolate map counts requests locally until the device's window is over; the
 *      request after that writes the count (pending + itself) in one upsert.
 *   2. A Cache API marker (lib/edge-cache.ts) tells other isolates of the datacenter that the
 *      device was written within the window; such an isolate keeps its count and adds it on
 *      its own next write after the window.
 * So `requests` is approximate, a lower bound: counts still held by an isolate that is evicted
 * or never sees the device again after its window are lost, and the last-seen time trails by up
 * to the window. Plays are not coalesced here (the play route already coalesces player bursts,
 * routes/play.ts): each resolved play adds 1 to `plays` straight away.
 */
import type { AddonRecord, Repo } from "../db/repo.ts";
import type { DeviceSighting } from "../db/device-store.ts";
import { edgeJson } from "../lib/edge-cache.ts";
import { defer, isoNow, originOf, type C, type ServerCtx } from "./context.ts";

/** a device's requests are written to D1 at most this often (per datacenter) */
export const DEVICE_WRITE_INTERVAL_S = 10 * 60;
/** devices not seen for this long are deleted by the daily retention (scheduled.ts) */
export { DEVICE_RETENTION_DAYS } from "@shared/api.ts";
/** stored User-Agent length */
export const USER_AGENT_MAX = 256;
/** per-isolate entries kept; past this the oldest go (their unwritten counts are lost) */
const LOCAL_MAX = 2000;

const WINDOW_MS = DEVICE_WRITE_INTERVAL_S * 1000;

/** the client IP Cloudflare saw, or null (not through Cloudflare) */
export function clientIp(c: C): string | null {
  return c.req.header("CF-Connecting-IP")?.trim() || null;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** What a request tells about its device: User-Agent and Cloudflare's location metadata. */
export function deviceInfo(
  headers: Headers,
  cf: Record<string, unknown> | undefined,
): Pick<DeviceSighting, "userAgent" | "country" | "city" | "asn" | "asOrg"> {
  const asn = cf?.asn;
  return {
    userAgent: str(headers.get("User-Agent"))?.slice(0, USER_AGENT_MAX) ?? null,
    country: str(cf?.country),
    city: str(cf?.city),
    asn: typeof asn === "number" && Number.isInteger(asn) && asn > 0 ? asn : null,
    asOrg: str(cf?.asOrganization),
  };
}

function requestInfo(c: C) {
  const cf = (c.req.raw as { cf?: Record<string, unknown> }).cf;
  return deviceInfo(c.req.raw.headers, cf);
}

interface Local {
  /** this isolate writes again from this time (ms) */
  writeAfter: number;
  /** requests counted since the last write */
  requests: number;
}

export interface DeviceTracker {
  /** counts a request of a resolved (valid, enabled) addon */
  seen(c: C, repo: Repo, addon: AddonRecord): void;
  /** counts a resolved play */
  played(c: C, repo: Repo, addon: AddonRecord): void;
}

/** One per app instance (one per isolate). */
export function deviceTracker(sc: ServerCtx): DeviceTracker {
  const local = new Map<string, Local>();

  function slot(key: string, now: number): Local | undefined {
    const cur = local.get(key);
    if (cur || local.size < LOCAL_MAX) return cur;
    for (const [k, e] of local) if (e.writeAfter <= now && e.requests === 0) local.delete(k);
    if (local.size >= LOCAL_MAX) local.delete(local.keys().next().value ?? "");
    return undefined;
  }

  return {
    seen(c, repo, addon) {
      const ip = clientIp(c);
      if (!ip) return;
      const key = `${addon.id}|${ip}`;
      const now = sc.now();
      const cur = slot(key, now);
      if (cur && now < cur.writeAfter) {
        cur.requests += 1;
        return;
      }
      const requests = (cur?.requests ?? 0) + 1;
      // set before any await: concurrent requests on this isolate count into the new entry
      const next: Local = { writeAfter: now + WINDOW_MS, requests: 0 };
      local.delete(key); // re-insert: the map's order stays oldest-first
      local.set(key, next);
      const markers = edgeJson(sc.edgeCache(c.env), originOf(c), "device");
      const sighting: DeviceSighting = {
        addonId: addon.id,
        ip,
        at: isoNow(sc),
        requests,
        plays: 0,
        ...requestInfo(c),
      };
      defer(c, async () => {
        const other = await markers.get<number>(key);
        if (other !== null && other > now) {
          // another isolate wrote this device within the window: keep the count for later
          next.requests += requests;
          return;
        }
        await markers.put(key, now + WINDOW_MS, DEVICE_WRITE_INTERVAL_S);
        await repo.recordDevice(sighting);
      });
    },

    played(c, repo, addon) {
      const ip = clientIp(c);
      if (!ip) return;
      const sighting: DeviceSighting = {
        addonId: addon.id,
        ip,
        at: isoNow(sc),
        requests: 0,
        plays: 1,
        ...requestInfo(c),
      };
      defer(c, () => repo.recordDevice(sighting));
    },
  };
}
