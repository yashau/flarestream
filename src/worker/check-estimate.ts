/**
 * How long a debrid cache-check request takes, learned from recent ones (deadline.ts): the
 * stream route's sources may run until the check must start, so the better the estimate,
 * the more of them make the first answer.
 *
 * One KV entry per provider holds a moving average of observed request times. A search reads
 * it while the meta resolves (default CHECK_ESTIMATE_DEFAULT_MS without one) and, after the
 * response, folds in what its own requests took. The entry is rewritten only when the
 * average moved by CHECK_ESTIMATE_REWRITE_SHARE or is older than CHECK_ESTIMATE_REWRITE_S,
 * so busy titles don't write KV on every search.
 */
import type { DebridProviderId } from "@shared/api.ts";

/** before any check was measured */
export const CHECK_ESTIMATE_DEFAULT_MS = 1_300;
/** the estimate stays within these bounds, whatever was measured */
export const CHECK_ESTIMATE_MIN_MS = 400;
export const CHECK_ESTIMATE_MAX_MS = 2_500;
/** the average times this: a check slower than usual still fits */
export const CHECK_ESTIMATE_HEADROOM = 1.2;
/** weight of a new measurement in the moving average */
export const CHECK_ESTIMATE_WEIGHT = 0.3;
/** rewritten when the average moved by this share of itself... */
export const CHECK_ESTIMATE_REWRITE_SHARE = 0.1;
/** (and by more than this many ms) */
export const CHECK_ESTIMATE_REWRITE_MIN_MS = 20;
/** ...or when it is this old */
export const CHECK_ESTIMATE_REWRITE_S = 3600;
/** KV keeps an entry this long without a search to refresh it */
const CHECK_ESTIMATE_TTL_S = 7 * 24 * 3600;

/** key prefix of the entries: bump its version when the stored data changes */
export const CHECK_ESTIMATE_PREFIX = "check-ms:v1:";

export interface CheckTimeEntry {
  /** moving average of request times, ms */
  avgMs: number;
  /** when it was written, ms */
  at: number;
}

const key = (provider: DebridProviderId) => `${CHECK_ESTIMATE_PREFIX}${provider}`;

/** the stored average, or null (none yet, or KV failed) */
export async function readCheckTime(
  kv: KVNamespace | undefined,
  provider: DebridProviderId,
): Promise<CheckTimeEntry | null> {
  if (!kv) return null;
  try {
    const got = await kv.get<CheckTimeEntry>(key(provider), "json");
    return got && typeof got.avgMs === "number" && typeof got.at === "number" ? got : null;
  } catch {
    return null;
  }
}

/** the time to set aside for one cache-check request */
export function checkEstimateMs(entry: CheckTimeEntry | null): number {
  if (!entry) return CHECK_ESTIMATE_DEFAULT_MS;
  const ms = Math.round(entry.avgMs * CHECK_ESTIMATE_HEADROOM);
  return Math.min(CHECK_ESTIMATE_MAX_MS, Math.max(CHECK_ESTIMATE_MIN_MS, ms));
}

/** the average after `samples` (request times, ms), or null when nothing needs writing */
export function nextCheckTime(
  previous: CheckTimeEntry | null,
  samples: number[],
  nowMs: number,
): CheckTimeEntry | null {
  if (samples.length === 0) return null;
  let avg = previous?.avgMs ?? (samples[0] as number);
  for (const s of samples) avg += CHECK_ESTIMATE_WEIGHT * (s - avg);
  avg = Math.round(avg);
  if (previous) {
    const moved =
      Math.abs(avg - previous.avgMs) >
      Math.max(CHECK_ESTIMATE_REWRITE_MIN_MS, previous.avgMs * CHECK_ESTIMATE_REWRITE_SHARE);
    const old = nowMs - previous.at >= CHECK_ESTIMATE_REWRITE_S * 1000;
    if (!moved && !old) return null;
  }
  return { avgMs: avg, at: nowMs };
}

/** stores what this search's checks took (best-effort) */
export async function saveCheckTime(
  kv: KVNamespace | undefined,
  provider: DebridProviderId,
  previous: CheckTimeEntry | null,
  samples: number[],
  nowMs: number,
): Promise<void> {
  const next = nextCheckTime(previous, samples, nowMs);
  if (!kv || !next) return;
  try {
    await kv.put(key(provider), JSON.stringify(next), { expirationTtl: CHECK_ESTIMATE_TTL_S });
  } catch {
    // an estimate is an optimisation
  }
}
