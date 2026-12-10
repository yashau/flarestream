/**
 * applyFilters: dedupe -> request match -> every FilterProfile rule -> rank -> limits.
 */
import type {
  Candidate,
  MediaMeta,
  MediaRequest,
  ParsedRelease,
  RankHints,
} from "../core/types.ts";
import type { FilterProfile, HdrMode, VisualTag } from "@shared/filters.ts";
import { isAdult } from "./adult.ts";
import { matchesRequest } from "./match.ts";
import { channelLayout, limitLanguage } from "./preferences.ts";
import { rankCandidates, rankingLanguages } from "./rank.ts";
import {
  languageDropReason,
  releaseLanguages,
  type LanguageDropReason,
} from "./release-languages.ts";
import { nameDropReason, type NameDropReason } from "./name-rules.ts";
import { notYetReleased } from "./release-gate.ts";
import { sizeRuleDropReason } from "./size-rules.ts";
import { dvLayer } from "./tags.ts";

/** Re-check title/season coverage here so the server can't show a wrong release by accident. */
export const ENFORCE_MATCH_IN_FILTERS = true;
/** minSeeders is skipped for releases the debrid service already has (seeds don't matter then). */
export const SEEDERS_IGNORED_WHEN_CACHED = true;

const HDR_LIKE: VisualTag[] = ["dv", "hdr", "hdr10", "hdr10plus", "hlg"];

function hdrAllowed(p: ParsedRelease, mode: HdrMode): boolean {
  const v = new Set(p.visual);
  switch (mode) {
    case "any":
      return true;
    case "no-dv":
      return !v.has("dv");
    case "no-dv-only":
      return dvLayer(p.visual) !== "dv-only";
    case "sdr-only":
      return !HDR_LIKE.some((t) => v.has(t));
  }
}

function haystack(c: Candidate): string {
  return `${c.result.title} ${c.file?.name ?? ""}`.toLowerCase();
}

/** Why a profile rule drops a release; null when every rule passes. */
export type DropReason =
  | "extra"
  | "unreleased"
  | "adult"
  | "resolution"
  | "source"
  | "codec"
  | "visual"
  | "audio"
  | "channels"
  | "hdr"
  | "uncached"
  | "season-pack"
  | "size"
  | "bitrate"
  | "seeders"
  | "excluded-keyword"
  | "missing-keyword"
  | NameDropReason
  | LanguageDropReason;

/**
 * The first FilterProfile rule that drops this candidate (null = kept). Does not include the
 * request match, which needs real metadata; used by the admin UI's filter preview.
 */
export function ruleDropReason(
  c: Candidate,
  profile: FilterProfile,
  req: Pick<MediaRequest, "type" | "season" | "episode">,
  meta: MediaMeta,
  now: number = Date.now(),
): DropReason | null {
  const p = c.parsed;
  const isMovie = req.type === "movie";
  if (p.isExtra) return "extra";
  // hidden unless switched on, whatever the library holds (engine/adult.ts)
  if (profile.showAdult !== true && isAdult(c.result.title, meta)) return "adult";
  // what the person already has in their library plays whatever the calendar says
  if (profile.hideUnreleased && !c.inLibrary && notYetReleased(meta, req, now)) {
    return "unreleased";
  }
  if (!profile.resolutions.includes(p.resolution)) return "resolution";
  if (profile.excludeSources.includes(p.source)) return "source";
  if (profile.excludeCodecs.includes(p.codec)) return "codec";
  if (p.visual.some((t) => profile.excludeVisual.includes(t))) return "visual";
  if (p.audio.some((t) => profile.excludeAudio.includes(t))) return "audio";
  if (profile.excludeChannels?.includes(channelLayout(p.channels))) return "channels";
  if (!hdrAllowed(p, profile.hdrMode)) return "hdr";
  // a torrent already in the account plays at once, whatever the service's cache says
  if (profile.cachedOnly && c.cached === false && !c.inLibrary) return "uncached";
  if (!isMovie && profile.seasonPacks === "exclude" && p.isPack) return "season-pack";

  const sized = sizeRuleDropReason(c, profile, meta, isMovie);
  if (sized) return sized;

  const seeders = c.result.seeders;
  const seedsMatter = !(SEEDERS_IGNORED_WHEN_CACHED && (c.cached === true || c.inLibrary));
  if (seedsMatter && seeders !== null && seeders < profile.minSeeders) return "seeders";

  const text = haystack(c);
  if (profile.excludeKeywords.some((k) => text.includes(k.toLowerCase()))) {
    return "excluded-keyword";
  }
  if (
    profile.requireKeywords.length > 0 &&
    !profile.requireKeywords.some((k) => text.includes(k.toLowerCase()))
  ) {
    return "missing-keyword";
  }
  const named = nameDropReason(c, profile);
  if (named) return named;
  return languageDropReason(releaseLanguages(c, meta), profile, meta);
}

function passes(c: Candidate, profile: FilterProfile, req: MediaRequest, meta: MediaMeta): boolean {
  if (c.parsed.isExtra) return false;
  if (ENFORCE_MATCH_IN_FILTERS && !matchesRequest(c.parsed, meta, req)) return false;
  return ruleDropReason(c, profile, req, meta) === null;
}

/** One candidate per info hash (case-insensitive); the best-seeded copy wins. */
function dedupe(candidates: Candidate[]): Candidate[] {
  const byHash = new Map<string, Candidate>();
  for (const c of candidates) {
    const key = c.infoHash.toLowerCase();
    const prev = byHash.get(key);
    if (!prev || (c.result.seeders ?? -1) > (prev.result.seeders ?? -1)) byHash.set(key, c);
  }
  return [...byHash.values()];
}

export function applyFilters(
  candidates: Candidate[],
  profile: FilterProfile,
  req: MediaRequest,
  meta: MediaMeta,
  hints?: RankHints,
): Candidate[] {
  const kept = dedupe(candidates).filter((c) => passes(c, profile, req, meta));
  return rankAndLimit(kept, profile, meta, req.type === "movie", hints);
}

/**
 * Sort the kept candidates (with optional ranking hints), then apply maxPerResolution,
 * maxPerSource, maxPerLanguage and maxResults.
 */
export function rankAndLimit(
  kept: Candidate[],
  profile: FilterProfile,
  meta: MediaMeta,
  isMovie: boolean,
  hints?: RankHints,
): Candidate[] {
  const ranked = rankCandidates(kept, profile, meta, isMovie, hints);
  const perRes = new Map<string, number>();
  const perLang = new Map<string, number>();
  const perSource = new Map<string, number>();
  const maxLang = profile.maxPerLanguage ?? 0;
  const maxSource = profile.maxPerSource ?? 0;
  const out: Candidate[] = [];
  for (const c of ranked) {
    if (out.length >= profile.maxResults) break;
    const n = perRes.get(c.parsed.resolution) ?? 0;
    if (profile.maxPerResolution > 0 && n >= profile.maxPerResolution) continue;
    const s = perSource.get(c.parsed.source) ?? 0;
    if (maxSource > 0 && s >= maxSource) continue;
    const lang =
      maxLang > 0 ? limitLanguage(rankingLanguages(c, meta), profile.preferredLanguages) : "";
    const l = perLang.get(lang) ?? 0;
    if (maxLang > 0 && l >= maxLang) continue;
    perRes.set(c.parsed.resolution, n + 1);
    perSource.set(c.parsed.source, s + 1);
    perLang.set(lang, l + 1);
    out.push(c);
  }
  return out;
}
