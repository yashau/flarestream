/**
 * What a release's audio and subtitles are once the title's metadata is known, and the language
 * rules built on that: required / excluded languages (filters) and original-language rules
 * (ranking). Pure; the same code runs in the admin UI's live preview.
 *
 * Resolution, from what the name says (engine/languages.ts):
 * - named audio languages → those; a multi/dual-audio release also carries the original language
 * - "MULTi" / "Dual Audio" naming nothing → the original language (others unknown)
 * - nothing at all → the original language (an undubbed release keeps the title's own audio)
 * - "Dubbed" naming nothing, or no original language known → unknown
 * Subtitles are what the name says; for anime, a fansub-style name ("[Group] Show - 05 …") or a
 * dual-audio release that names none is taken as English subtitles.
 */
import type { Candidate, MediaMeta } from "../core/types.ts";
import type { FilterProfile, OriginalLanguageRule } from "@shared/filters.ts";

/** Anime ids with no original language from TMDB/TVDB: Japanese. */
export const ANIME_ORIGINAL_LANGUAGE = "ja";
/** Anime release conventions (fansub names, dual audio) imply subtitles in this language. */
export const ANIME_SUBTITLE_LANGUAGE = "en";

/** "[Group] Title - 05 [1080p]" / "[Group] Title (Season 2) [1080p]" */
const FANSUB_NAME = /^\s*[[【][^\]】]+[\]】]\s*\S/;

export interface ReleaseLanguages {
  /** resolved audio languages (ISO 639-1); empty when unknown */
  audio: string[];
  /** the release names its audio languages itself */
  explicit: boolean;
  /** multi-language / dual-audio release */
  multi: boolean;
  /** nothing is known about the audio language */
  unknown: boolean;
  /** subtitle languages (ISO 639-1), "multi" for multi-language subtitles */
  subtitles: string[];
}

export function isAnime(meta: MediaMeta): boolean {
  const ids = [meta.anilistId, meta.malId, meta.kitsuId, meta.anidbId];
  if (ids.some((id) => id != null)) return true;
  return meta.animation === true && meta.originalLanguage === ANIME_ORIGINAL_LANGUAGE;
}

/** The title's original language: metadata, else Japanese for anime; null when unknown. */
export function originalLanguageOf(meta: MediaMeta): string | null {
  if (meta.originalLanguage) return meta.originalLanguage;
  const ids = [meta.anilistId, meta.malId, meta.kitsuId, meta.anidbId];
  return ids.some((id) => id != null) ? ANIME_ORIGINAL_LANGUAGE : null;
}

export function releaseLanguages(c: Candidate, meta: MediaMeta): ReleaseLanguages {
  const p = c.parsed;
  const original = originalLanguageOf(meta);
  const tagged = p.languages.includes("multi");
  const named = p.languages.filter((l) => l !== "multi");
  const explicit = named.length > 0;
  let audio: string[];
  if (explicit) {
    audio = tagged && original && !named.includes(original) ? [...named, original] : named;
  } else if (p.dubbed && !tagged) audio = [];
  else audio = original ? [original] : [];
  // two named audio languages ("RUS ENG", "Hindi English") are a dual-audio release too
  const multi = tagged || named.length > 1;

  let subtitles = p.subtitles ?? [];
  if (subtitles.length === 0 && isAnime(meta) && !explicit) {
    const fansub = FANSUB_NAME.test(c.result.title);
    if (fansub || tagged) subtitles = [ANIME_SUBTITLE_LANGUAGE];
  }
  return { audio, explicit, multi, unknown: audio.length === 0 && !multi, subtitles };
}

/** "original" → the original language (dropped while unknown); other entries as they are. */
function codesOf(list: readonly string[], original: string | null): Set<string> {
  const out = new Set<string>();
  for (const v of list) {
    if (v === "original") {
      if (original) out.add(original);
    } else if (v !== "multi" && v !== "unknown") out.add(v);
  }
  return out;
}

export type LanguageDropReason = "missing-language" | "excluded-language";

/** Why the required / excluded language rules drop this release (null = kept). */
export function languageDropReason(
  langs: ReleaseLanguages,
  profile: FilterProfile,
  meta: MediaMeta,
): LanguageDropReason | null {
  const original = originalLanguageOf(meta);
  const excluded = profile.excludedLanguages ?? [];
  if (excluded.length > 0) {
    if (excluded.includes("unknown") && langs.unknown) return "excluded-language";
    if (excluded.includes("multi") && langs.multi) return "excluded-language";
    const codes = codesOf(excluded, original);
    // a multi release naming nothing may hold any language: only "multi" drops it
    const judged = langs.multi && !langs.explicit ? [] : langs.audio;
    const hit = judged.filter((l) => codes.has(l));
    const strict = profile.strictLanguageExclusion === true;
    if (hit.length > 0 && (strict || hit.length === judged.length)) return "excluded-language";
  }
  const required = profile.requiredLanguages ?? [];
  if (required.length > 0) {
    if (langs.unknown) return null;
    if (langs.multi && (required.includes("multi") || !langs.explicit)) return null;
    const codes = codesOf(required, original);
    if (!langs.audio.some((l) => codes.has(l))) return "missing-language";
  }
  return null;
}

/** The first rule whose `whenOriginal` matches the title's original language, if any. */
export function matchingRule(
  rules: readonly OriginalLanguageRule[] | undefined,
  original: string | null,
): OriginalLanguageRule | null {
  for (const rule of rules ?? []) {
    const w = rule.whenOriginal;
    if (w === "any") return rule;
    if (original === null) continue;
    if (w.startsWith("not:") ? original !== w.slice(4) : original === w) return rule;
  }
  return null;
}

/**
 * Rule tiers (higher ranks first): 3 = preferred audio with the preferred subtitles (or
 * multi-language subtitles, or no subtitle preference), 2 = preferred audio with no subtitles
 * mentioned, 1 = preferred audio with only other subtitles, 0 = not the preferred audio.
 */
export function ruleTier(
  langs: ReleaseLanguages,
  rule: OriginalLanguageRule,
  original: string | null,
): number {
  const audio = rule.preferAudio === "original" ? original : rule.preferAudio;
  if (!audio || !langs.audio.includes(audio)) return 0;
  const subs = rule.preferSubtitles;
  if (subs === null) return 3;
  if (langs.subtitles.includes(subs) || langs.subtitles.includes("multi")) return 3;
  return langs.subtitles.length === 0 ? 2 : 1;
}

/** Ranking key for the profile's original-language rules; null when no rule applies. */
export function originalLanguageScorer(
  profile: FilterProfile,
  meta: MediaMeta,
): ((c: Candidate) => number) | null {
  const original = originalLanguageOf(meta);
  const rule = matchingRule(profile.originalLanguageRules, original);
  if (!rule) return null;
  if (rule.preferAudio === "original" && original === null) return null;
  return (c) => ruleTier(releaseLanguages(c, meta), rule, original);
}
