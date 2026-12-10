/**
 * Usage tracking for the public addon routes (all writes happen in waitUntil).
 */
import type { AddonRecord, EventInput, Repo } from "../db/repo.ts";
import { edgeJson } from "../lib/edge-cache.ts";
import { defer, isoNow, originOf, type C, type ServerCtx } from "./context.ts";

/** repeated plays of the same addon + hash within this window count once */
export const PLAY_DEDUPE_S = 5 * 60;
/** manifest fetches (app start, refresh) count at most once per addon per window */
export const MANIFEST_DEDUPE_S = 60 * 60;
/** addons.last_seen_at is written at most this often */
export const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;

export type NewEvent = Omit<EventInput, "addonId" | "at">;

export function recordEvent(c: C, sc: ServerCtx, repo: Repo, addon: AddonRecord, ev: NewEvent) {
  const at = isoNow(sc);
  defer(c, () => repo.insertEvent({ ...ev, addonId: addon.id, at }));
}

/**
 * Record unless an event with the same dedupe key was recorded within `windowS`.
 * The marker lives in the Cache API (per datacenter, visible immediately, no KV write
 * quota); it is best-effort, which is fine for stats.
 */
export function recordEventOnce(
  c: C,
  sc: ServerCtx,
  repo: Repo,
  addon: AddonRecord,
  ev: NewEvent,
  dedupeKey: string,
  windowS: number,
) {
  const at = isoNow(sc);
  const markers = edgeJson(sc.edgeCache(c.env), originOf(c), "dedupe");
  defer(c, async () => {
    if ((await markers.get(dedupeKey)) !== null) return;
    await markers.put(dedupeKey, 1, windowS);
    await repo.insertEvent({ ...ev, addonId: addon.id, at });
  });
}

export function touchLastSeen(c: C, sc: ServerCtx, repo: Repo, addon: AddonRecord) {
  const last = addon.lastSeenAt ? Date.parse(addon.lastSeenAt) : Number.NaN;
  if (!Number.isNaN(last) && sc.now() - last < LAST_SEEN_THROTTLE_MS) return;
  const at = isoNow(sc);
  defer(c, () => repo.touchAddon(addon.id, at));
}
