/**
 * Per-value preference lists of a filter profile (preferSources, preferCodecs, preferVisual,
 * preferAudio, preferChannels), audio-channel classes and the per-language result key.
 */
import type { ChannelLayout } from "@shared/filters.ts";

/**
 * A listed value outranks every unlisted one: its list rank is multiplied by this, which is
 * larger than any sort key's usual score, and the usual score is added to break ties.
 */
export const PREFER_WEIGHT = 1000;

/**
 * n for the first list entry … 1 for the last, taking the best of `values` (a release can carry
 * several visual or audio tags); 0 when none is listed or there is no list.
 */
export function preferRank<T>(list: readonly T[] | undefined, values: readonly T[]): number {
  if (!list || list.length === 0) return 0;
  let best = -1;
  for (const v of values) {
    const i = list.indexOf(v);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best < 0 ? 0 : list.length - best;
}

/** The usual score, lifted above every unlisted value when the release has a listed one. */
export function withPreference<T>(
  list: readonly T[] | undefined,
  values: readonly T[],
  usual: number,
): number {
  return preferRank(list, values) * PREFER_WEIGHT + usual;
}

/** Main channel count of a parsed "5.1" / "7.1" / "2.0"; 0 when unknown. */
export function channelCount(channels: string | null): number {
  if (!channels) return 0;
  const n = Number.parseFloat(channels);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** The channel class a release falls in (see CHANNEL_LAYOUTS). */
export function channelLayout(channels: string | null): ChannelLayout {
  const n = channelCount(channels);
  if (n >= 7) return "7.1";
  if (n >= 5) return "5.1";
  if (n >= 2) return "2.0";
  if (n >= 1) return "1.0";
  return "unknown";
}

/**
 * The language a release counts under for maxPerLanguage: the first of the person's preferred
 * languages it has, else its first ranking language (see rankingLanguages).
 */
export function limitLanguage(languages: readonly string[], preferred: readonly string[]): string {
  return preferred.find((p) => languages.includes(p)) ?? languages[0] ?? "unknown";
}
