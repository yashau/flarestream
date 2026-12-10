/**
 * "Hide titles not yet released" (profile.hideUnreleased): before a movie is out digitally,
 * or before an episode has aired, what sources list is almost always a fake or a camera
 * recording. Decided per request from the title's metadata; unknown dates never hide anything.
 */
import type { MediaMeta, MediaRequest } from "../core/types.ts";

/**
 * Days of leeway after a scheduled date: releases can appear a day early in some time zones,
 * so a date counts as reached this many days before it.
 */
export const RELEASE_GRACE_DAYS = 1;

/**
 * A movie in theaters with no digital, physical or TV release on TMDB counts as unreleased for
 * this many days after its first theatrical date. After that, a missing home release is taken
 * to be a gap in TMDB's data (common for older and non-US films) and nothing is hidden.
 */
export const THEATRICAL_ONLY_DAYS = 120;

const DAY_MS = 24 * 3600 * 1000;

/** YYYY-MM-DD (UTC) of a timestamp. */
export function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** True when `date` is still in the future, allowing RELEASE_GRACE_DAYS. */
function upcoming(date: string, now: number): boolean {
  return date > dayOf(now + RELEASE_GRACE_DAYS * DAY_MS);
}

function movieUnreleased(meta: MediaMeta, now: number): boolean {
  const dates = meta.releaseDates;
  const first = dates?.theatrical ?? dates?.primary ?? null;
  const recent = first !== null && first > dayOf(now - THEATRICAL_ONLY_DAYS * DAY_MS);
  // long out in theaters: released, even when TMDB lists only a later disc or re-release
  if (first && !recent) return false;
  if (dates?.digital) return upcoming(dates.digital, now);
  // not out yet, or in theaters only and recent (likely CAM)
  if (first) return true;
  // no dates at all: only a release year after the current one says "not out yet"
  return meta.year !== null && meta.year > new Date(now).getUTCFullYear();
}

function episodeUnreleased(
  meta: MediaMeta,
  req: Pick<MediaRequest, "season" | "episode">,
  now: number,
): boolean {
  if (req.season === null || req.episode === null) return false;
  if (meta.episodeAirDate) return upcoming(meta.episodeAirDate, now);
  const next = meta.nextEpisode;
  if (!next || !upcoming(next.airDate, now)) return false;
  // the next episode hasn't aired, so neither has anything after it
  return req.season > next.season || (req.season === next.season && req.episode >= next.episode);
}

/** Whether the requested title / episode is not out yet, by its metadata. */
export function notYetReleased(
  meta: MediaMeta,
  req: Pick<MediaRequest, "type" | "season" | "episode">,
  now: number,
): boolean {
  return req.type === "movie" ? movieUnreleased(meta, now) : episodeUnreleased(meta, req, now);
}
