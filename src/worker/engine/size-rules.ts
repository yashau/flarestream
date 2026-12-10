/**
 * Size limits (overall and per resolution) and the bitrate limit of a filter profile.
 */
import type { FilterProfile, Range } from "@shared/filters.ts";
import type { Candidate, MediaMeta } from "../core/types.ts";
import { bitrateMbps, BYTES_PER_GB, playableSize } from "./rank.ts";

/** True when `value` lies within the range (a null side is unbounded). */
export function inRange(value: number, range: Range | undefined): boolean {
  if (!range) return true;
  if (range.min !== null && value < range.min) return false;
  if (range.max !== null && value > range.max) return false;
  return true;
}

/** The profile's per-resolution size bounds for this release, if any. */
export function resolutionSizeRange(
  c: Pick<Candidate, "parsed">,
  profile: FilterProfile,
  isMovie: boolean,
): Range | undefined {
  const sizes = profile.sizeByResolution?.[c.parsed.resolution];
  return isMovie ? sizes?.movie : sizes?.episode;
}

/**
 * Why the size / bitrate rules drop this candidate; null = kept. Unknown sizes and bitrates
 * (no size, a pack of unknown episode count, no runtime) are kept.
 */
export function sizeRuleDropReason(
  c: Candidate,
  profile: FilterProfile,
  meta: MediaMeta,
  isMovie: boolean,
): "size" | "bitrate" | null {
  const size = playableSize(c, meta, isMovie, false);
  if (size !== null) {
    const gb = size / BYTES_PER_GB;
    if (!inRange(gb, isMovie ? profile.movieSizeGb : profile.episodeSizeGb)) return "size";
    if (!inRange(gb, resolutionSizeRange(c, profile, isMovie))) return "size";
  }
  if (profile.bitrateMbps) {
    const rate = bitrateMbps(c, meta, isMovie, false);
    if (rate !== null && !inRange(rate, profile.bitrateMbps)) return "bitrate";
  }
  return null;
}
