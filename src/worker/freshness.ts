/**
 * How fresh a stream list must be. A new upload is visible within a bound that depends on the
 * title: "hot" titles (a movie just released, a series airing now) get a short one, the rest
 * a longer one. Every caching layer between a source and the person's app takes its share:
 *
 *   source result caches  (sourceMaxAgeS: a search ignores cached source answers older)
 * + the KV stream list     (mustRefreshAfterS: older lists are searched again before answering)
 * + the app's own cache    (clientMaxAgeS: Cache-Control max-age / cacheMaxAge)
 * = visibilityBoundS, the longest a release indexed by a source can stay out of the list.
 *
 * Between refreshAfterS and mustRefreshAfterS a cached list is served at once and searched
 * again in the background, so most requests never wait.
 */
import type { MediaMeta } from "./core/types.ts";

export type Freshness = "hot" | "cold";

export interface FreshnessBounds {
  /** a cached list older than this is served and searched again in the background */
  refreshAfterS: number;
  /**
   * a cached list older than this is searched again before answering (for at most
   * FRESH_WAIT_MS; a slower search finishes in the background and the cached list is served)
   */
  mustRefreshAfterS: number;
  /** a search uses cached source answers only while younger than this */
  sourceMaxAgeS: number;
  /** how long the app may keep a non-empty list (Cache-Control max-age, cacheMaxAge) */
  clientMaxAgeS: number;
}

export const FRESHNESS: Record<Freshness, FreshnessBounds> = {
  hot: { refreshAfterS: 30, mustRefreshAfterS: 60, sourceMaxAgeS: 30, clientMaxAgeS: 30 },
  cold: {
    refreshAfterS: 4 * 60,
    mustRefreshAfterS: 8 * 60,
    sourceMaxAgeS: 5 * 60,
    clientMaxAgeS: 2 * 60,
  },
};

/**
 * How long a search may run before a request that must refresh gets the cached list instead
 * (the search then finishes in the background). Keeps apps with short timeouts (auto-play)
 * answered quickly.
 */
export const FRESH_WAIT_MS = 2_500;

/** a movie is hot this many days after its digital release ... */
export const HOT_MOVIE_DIGITAL_DAYS = 30;
/** ... or, with no digital release date known, this many days after its first release */
export const HOT_MOVIE_RELEASE_DAYS = 120;
/** a series is hot while an episode aired within this many days */
export const HOT_SERIES_AIRED_DAYS = 14;
/** ... and while the requested episode aired within this many days */
export const HOT_EPISODE_AIRED_DAYS = 7;
/** hot from this many days before a dated release (early uploads, time zones) */
export const HOT_LEAD_DAYS = 2;

const DAY_MS = 86_400_000;

/** longest time a release indexed by a source can stay out of the person's list */
export function visibilityBoundS(b: FreshnessBounds): number {
  return b.sourceMaxAgeS + b.mustRefreshAfterS + b.clientMaxAgeS;
}

function dayMs(date: string | null | undefined): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}/.test(date)) return null;
  const ms = Date.parse(date.slice(0, 10));
  return Number.isFinite(ms) ? ms : null;
}

/** `date` lies within [now - afterDays, now + HOT_LEAD_DAYS] */
function recent(date: string | null | undefined, afterDays: number, nowMs: number): boolean {
  const at = dayMs(date);
  if (at === null) return false;
  return at <= nowMs + HOT_LEAD_DAYS * DAY_MS && at >= nowMs - afterDays * DAY_MS;
}

/** Hot: a movie released (digitally) lately, or a series with an episode aired lately. */
export function freshnessOf(meta: MediaMeta | null, nowMs: number): Freshness {
  if (!meta) return "cold";
  if (meta.type === "movie") {
    const dates = meta.releaseDates;
    const hot = dates?.digital
      ? recent(dates.digital, HOT_MOVIE_DIGITAL_DAYS, nowMs)
      : recent(dates?.primary ?? dates?.theatrical, HOT_MOVIE_RELEASE_DAYS, nowMs);
    return hot ? "hot" : "cold";
  }
  const aired =
    recent(meta.lastAirDate, HOT_SERIES_AIRED_DAYS, nowMs) ||
    // the meta cache may predate the latest episode: an announced date that has come counts
    recent(meta.nextEpisode?.airDate, HOT_SERIES_AIRED_DAYS, nowMs) ||
    recent(meta.episodeAirDate, HOT_EPISODE_AIRED_DAYS, nowMs);
  return aired ? "hot" : "cold";
}
