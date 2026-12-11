/**
 * Ranking: one numeric score per sort key (higher = better), compared in `profile.sort` order,
 * behind the fixed debrid tier (cached or in the library, unknown, not cached). */
import type { Candidate, MediaMeta, RankHints } from "../core/types.ts";
import type { AudioTag, FilterProfile, SortKey } from "@shared/filters.ts";
import { RESOLUTIONS, SOURCES } from "@shared/filters.ts";
import { groupScore, hasPreferences, regexScore } from "./name-rules.ts";
import { channelCount, channelLayout, withPreference } from "./preferences.ts";
import { originalLanguageScorer, releaseLanguages } from "./release-languages.ts";

/**
 * Releases whose audio language can't be told (no tag and the original language unknown)
 * rank as this language (scene default).
 */
export const UNTAGGED_LANGUAGE = "en";
/** Used only for *ranking* packs by size when TMDB episode counts are unknown. */
export const DEFAULT_EPISODES_PER_SEASON = 10;

/** Sizes in profiles are "GB" in the binary sense (GiB), matching what torrent clients show. */
export const BYTES_PER_GB = 1024 ** 3;

const AUDIO_SCORE: Record<AudioTag, number> = {
  atmos: 9,
  dtsx: 9,
  truehd: 8,
  dtshdma: 8,
  flac: 6,
  ddp: 5,
  dts: 5,
  dd: 4,
  opus: 3,
  aac: 2,
  mp3: 1,
};

/** a release in the person's library plays at once: it scores as cached, never above */
function cachedScore(c: Candidate): number {
  return debridTier(c);
}

/** the opt-in "library" sort key: already in the person's debrid account first */
function libraryScore(c: Candidate): number {
  return c.inLibrary === true ? 1 : 0;
}

/**
 * Owner rule: what the person's debrid account can play now always comes first, whatever the
 * profile's sort says. The tier is a fixed key ahead of the profile's keys (stored templates
 * are not changed), so the profile's own order applies within each tier.
 *
 * Library releases share the cached tier (owner: ranking follows the sort): they rank above
 * other cached releases only when the profile's sort names the "library" key.
 */
export const DEBRID_TIERS_FIRST = true;

/**
 * 2 cached on the debrid service or already in the account's library, 1 unknown (e.g.
 * Real-Debrid, which can't tell before playing), 0 not cached.
 */
export function debridTier(c: Pick<Candidate, "cached" | "inLibrary">): number {
  if (c.inLibrary === true) return 2;
  return c.cached === true ? 2 : c.cached === null ? 1 : 0;
}

function visualScore(c: Candidate, profile: FilterProfile): number {
  if (!profile.preferHdr || profile.hdrMode === "sdr-only") return 0;
  const v = new Set(c.parsed.visual);
  const hdrLayer = v.has("hdr10plus") ? 2 : v.has("hdr10") || v.has("hdr") || v.has("hlg") ? 1 : 0;
  if (v.has("dv") && profile.hdrMode === "any") return 3 + hdrLayer / 10;
  return hdrLayer;
}

function codecScore(c: Candidate): number {
  const codec = c.parsed.codec;
  if (codec === "av1" || codec === "hevc") return 2;
  if (codec === "avc") return 1;
  return codec === "unknown" ? 0.5 : 0;
}

function audioScore(c: Candidate): number {
  const best = Math.max(0, ...c.parsed.audio.map((a) => AUDIO_SCORE[a]));
  return best * 10 + channelCount(c.parsed.channels);
}

/** Number of episodes a pack holds, from TMDB counts when known. */
export function packEpisodeCount(c: Candidate, meta: MediaMeta): number | null {
  const counts = meta.seasonEpisodeCounts;
  if (!counts) return null;
  const p = c.parsed;
  const seasons =
    p.seasons.length > 0
      ? p.seasons
      : p.isComplete
        ? Object.keys(counts)
            .map(Number)
            .filter((s) => s > 0)
        : [];
  if (seasons.length === 0) return null;
  let total = 0;
  for (const s of seasons) {
    const n = counts[s];
    if (n === undefined) return null;
    total += n;
  }
  return total > 0 ? total : null;
}

/**
 * Size of what will actually play: the selected file, the movie, or one episode's share of a
 * multi-episode / pack release. `estimate` allows a default episode count for packs (ranking only).
 */
export function playableSize(
  c: Candidate,
  meta: MediaMeta,
  isMovie: boolean,
  estimate: boolean,
): number | null {
  if (c.file) return c.file.sizeBytes;
  const size = c.result.sizeBytes;
  if (size === null) return null;
  if (isMovie) return size;
  const p = c.parsed;
  if (!p.isPack) return size / Math.max(1, p.episodes.length);
  const count = packEpisodeCount(c, meta);
  if (count !== null) return size / count;
  if (!estimate) return null;
  return size / (Math.max(1, p.seasons.length) * DEFAULT_EPISODES_PER_SEASON);
}

/**
 * Estimated video bitrate in Mb/s (10⁶ bits per second, as players show it): the size of what
 * will play over the title's runtime (a typical episode's for series). Null when either is
 * unknown. `estimate` allows a default episode count for packs (ranking only).
 */
export function bitrateMbps(
  c: Candidate,
  meta: MediaMeta,
  isMovie: boolean,
  estimate: boolean,
): number | null {
  const minutes = meta.runtimeMinutes;
  if (!minutes || minutes <= 0) return null;
  const size = playableSize(c, meta, isMovie, estimate);
  if (size === null || size <= 0) return null;
  return (size * 8) / (minutes * 60) / 1e6;
}

export function languageScore(languages: string[], preferred: string[]): number {
  if (preferred.length === 0) return 0;
  const named = languages.filter((l) => l !== "multi");
  const multi = languages.includes("multi");
  const effective = named.length > 0 ? named : multi ? [] : [UNTAGGED_LANGUAGE];
  const idx = preferred.findIndex((p) => effective.includes(p));
  if (idx >= 0) return (preferred.length - idx) * 2;
  return multi ? 1 : 0;
}

/**
 * Audio languages for the "language" sort key: the resolved audio (see release-languages.ts)
 * plus "multi" for multi/dual audio; unknown audio counts as UNTAGGED_LANGUAGE.
 */
export function rankingLanguages(c: Candidate, meta: MediaMeta): string[] {
  const langs = releaseLanguages(c, meta);
  const multi = langs.multi ? ["multi"] : [];
  if (langs.audio.length > 0) return [...langs.audio, ...multi];
  return langs.multi ? multi : [UNTAGGED_LANGUAGE];
}

type Scorer = (c: Candidate) => number;

export function scorers(
  profile: FilterProfile,
  meta: MediaMeta,
  isMovie: boolean,
): Record<SortKey, Scorer> {
  return {
    cached: cachedScore,
    library: libraryScore,
    resolution: (c) => RESOLUTIONS.length - RESOLUTIONS.indexOf(c.parsed.resolution),
    source: (c) =>
      withPreference(
        profile.preferSources,
        [c.parsed.source],
        SOURCES.length - SOURCES.indexOf(c.parsed.source),
      ),
    visual: (c) => withPreference(profile.preferVisual, c.parsed.visual, visualScore(c, profile)),
    codec: (c) => withPreference(profile.preferCodecs, [c.parsed.codec], codecScore(c)),
    audio: (c) => withPreference(profile.preferAudio, c.parsed.audio, audioScore(c)),
    channels: (c) =>
      withPreference(
        profile.preferChannels,
        [channelLayout(c.parsed.channels)],
        channelCount(c.parsed.channels),
      ),
    size: (c) => playableSize(c, meta, isMovie, true) ?? -1,
    seeders: (c) => c.result.seeders ?? -1,
    language: (c) => languageScore(rankingLanguages(c, meta), profile.preferredLanguages),
    group: (c) => groupScore(c, profile),
    regex: (c) => regexScore(c, profile),
    // unknown runtime: every release scores 0, so the key changes nothing (neutral)
    bitrate: (c) => bitrateMbps(c, meta, isMovie, true) ?? 0,
  };
}

/** sort keys that describe the release's quality; a preferred-group key goes just above the first */
const QUALITY_KEYS: readonly SortKey[] = ["resolution", "source", "visual", "codec", "audio"];

/** 2 for a best group, 1 for an alternative, 0 otherwise (case-insensitive); null = no hint */
export function preferGroupScorer(hints: RankHints | undefined): Scorer | null {
  const g = hints?.preferGroups;
  if (!g || g.best.length + g.alternatives.length === 0) return null;
  const best = new Set(g.best.map((x) => x.toLowerCase()));
  const alt = new Set(g.alternatives.map((x) => x.toLowerCase()));
  return (c) => {
    const group = c.parsed.group?.toLowerCase();
    if (!group) return 0;
    return best.has(group) ? 2 : alt.has(group) ? 1 : 0;
  };
}

/**
 * Owner-facing default: preferred patterns and groups rank above the quality keys when the
 * person set some but didn't place their key in the sort order themselves (patterns first,
 * then groups, then the community best-group hint). Placing the key in the sort order wins.
 */
export const AUTO_PLACE_PREFERENCES = true;

/** "regex" / "group" keys to add automatically (see AUTO_PLACE_PREFERENCES). */
export function automaticKeys(profile: FilterProfile): SortKey[] {
  if (!AUTO_PLACE_PREFERENCES) return [];
  const has = hasPreferences(profile);
  const out: SortKey[] = [];
  if (has.regex && !profile.sort.includes("regex")) out.push("regex");
  if (has.group && !profile.sort.includes("group")) out.push("group");
  return out;
}

/**
 * Profile sort keys that tier releases by debrid availability; the original-language rule goes
 * below them (and below the fixed debrid tier).
 */
const DEBRID_TIER_KEYS: readonly SortKey[] = ["cached", "library"];

/**
 * The debrid tier (DEBRID_TIERS_FIRST), then the profile's sort keys, plus the preferred-group
 * key above the first quality key and the original-language rule key right below the leading
 * debrid-tier keys (so within a tier it outranks resolution and source).
 */
function sortScorers(
  profile: FilterProfile,
  meta: MediaMeta,
  isMovie: boolean,
  hints: RankHints | undefined,
): Scorer[] {
  const all = scorers(profile, meta, isMovie);
  const keys = profile.sort.map((k) => all[k]);
  const automatic = automaticKeys(profile).map((k) => all[k]);
  const groups = preferGroupScorer(hints);
  if (groups) automatic.push(groups);
  if (automatic.length > 0) {
    const at = profile.sort.findIndex((k) => QUALITY_KEYS.includes(k));
    keys.splice(at < 0 ? keys.length : at, 0, ...automatic);
  }
  const rule = originalLanguageScorer(profile, meta);
  if (rule) {
    const at = profile.sort.findIndex((k) => !DEBRID_TIER_KEYS.includes(k));
    // never after the group key's index, so the rule stays above it
    keys.splice(at < 0 ? keys.length : at, 0, rule);
  }
  return DEBRID_TIERS_FIRST ? [debridTier, ...keys] : keys;
}

/** Stable sort by the profile's keys; `prefer` season packs breaks remaining ties. */
export function rankCandidates(
  candidates: Candidate[],
  profile: FilterProfile,
  meta: MediaMeta,
  isMovie: boolean,
  hints?: RankHints,
): Candidate[] {
  const keys = sortScorers(profile, meta, isMovie, hints);
  const preferPacks = !isMovie && profile.seasonPacks === "prefer";
  const rows = candidates.map((c, i) => ({ c, i, s: keys.map((f) => f(c)) }));
  rows.sort((a, b) => {
    for (let k = 0; k < keys.length; k++) {
      const d = (b.s[k] ?? 0) - (a.s[k] ?? 0);
      if (d !== 0) return d;
    }
    if (preferPacks && a.c.parsed.isPack !== b.c.parsed.isPack) return a.c.parsed.isPack ? -1 : 1;
    return a.i - b.i;
  });
  return rows.map((r) => r.c);
}
