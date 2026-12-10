import type { MediaMeta, MediaType, NextEpisode, ReleaseDates } from "../core/types.ts";

/** What one metadata source knows about a title. Merged in precedence order. */
export interface MetaFragment {
  source: "tmdb" | "tvdb" | "cinemeta" | "imdb";
  type: MediaType;
  imdbId: string | null;
  tmdbId: number | null;
  tvdbId: number | null;
  title: string;
  aliases: string[];
  year: number | null;
  seasonEpisodeCounts?: Record<number, number>;
  /** "season:episode" → absolute episode number (TVDB aired order) */
  absoluteByEpisode?: Record<string, number>;
  /** "ru-RU" → localized title (TMDB translations) */
  localTitles?: Record<string, string>;
  /** ISO 639-1 original language */
  originalLanguage?: string | null;
  /** TMDB adult-content flag */
  adult?: boolean;
  /** listed under Animation */
  animation?: boolean;
  /** movie runtime / typical episode runtime, minutes */
  runtimeMinutes?: number | null;
  /** movies: earliest theatrical / home release dates */
  releaseDates?: ReleaseDates;
  /** series: next scheduled episode */
  nextEpisode?: NextEpisode | null;
  /** series: latest aired episode's air date YYYY-MM-DD */
  lastAirDate?: string | null;
  /** series: "season:episode" → air date YYYY-MM-DD (TVDB) */
  episodeAirDates?: Record<string, string>;
}

/** A plausible running time in minutes (1 minute to 24 hours), else null. */
export function parseRuntime(value: unknown): number | null {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(/(\d+)\s*min/i.exec(value)?.[1] ?? Number.NaN)
        : Number.NaN;
  return Number.isFinite(n) && n >= 1 && n <= 24 * 60 ? Math.round(n) : null;
}

/** Cached, request-independent meta (absolute numbers are resolved per request). */
export interface ResolvedMeta {
  meta: MediaMeta;
  absoluteByEpisode?: Record<string, number>;
  /** "season:episode" → air date (resolved per request into meta.episodeAirDate) */
  episodeAirDates?: Record<string, string>;
  sources: MetaFragment["source"][];
}

export function parseYear(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value > 1800) return value;
  if (typeof value !== "string") return null;
  const m = /(\d{4})/.exec(value);
  if (!m) return null;
  const y = Number(m[1]);
  return y > 1800 ? y : null;
}

function norm(s: string): string {
  return s.trim().toLowerCase();
}

/** Dedupes case-insensitively, drops empties and anything equal to `exclude`. */
export function uniqueTitles(titles: Iterable<string>, exclude?: string): string[] {
  const seen = new Set<string>(exclude ? [norm(exclude)] : []);
  const out: string[] = [];
  for (const raw of titles) {
    const t = raw.trim();
    if (!t) continue;
    const k = norm(t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

/**
 * Merges fragments, first wins for scalar fields (title, year, episode counts);
 * ids are filled from whichever source knows them; aliases are the union, with
 * every non-primary title added as an alias.
 */
export function mergeFragments(fragments: MetaFragment[]): ResolvedMeta | null {
  const [primary, ...rest] = fragments;
  if (!primary) return null;
  const all = [primary, ...rest];
  const pick = <K extends keyof MetaFragment>(key: K): MetaFragment[K] | undefined => {
    for (const f of all) {
      const v = f[key];
      if (v !== null && v !== undefined) return v;
    }
    return undefined;
  };
  const aliases = uniqueTitles(
    all.flatMap((f) => (f === primary ? f.aliases : [f.title, ...f.aliases])),
    primary.title,
  );
  const meta: MediaMeta = {
    type: primary.type,
    imdbId: pick("imdbId") ?? null,
    tmdbId: pick("tmdbId") ?? null,
    tvdbId: pick("tvdbId") ?? null,
    title: primary.title,
    aliases,
    year: pick("year") ?? null,
  };
  if (primary.type === "series") {
    const counts = all.find(
      (f) => f.seasonEpisodeCounts && Object.keys(f.seasonEpisodeCounts).length > 0,
    )?.seasonEpisodeCounts;
    if (counts) meta.seasonEpisodeCounts = counts;
  }
  const local = all.find(
    (f) => f.localTitles && Object.keys(f.localTitles).length > 0,
  )?.localTitles;
  if (local) meta.localTitles = local;
  const original = pick("originalLanguage");
  if (original) meta.originalLanguage = original;
  if (all.some((f) => f.animation === true)) meta.animation = true;
  if (all.some((f) => f.adult === true)) meta.adult = true;
  const runtime = pick("runtimeMinutes");
  if (runtime) meta.runtimeMinutes = runtime;
  const abs = all.find(
    (f) => f.absoluteByEpisode && Object.keys(f.absoluteByEpisode).length > 0,
  )?.absoluteByEpisode;
  const releaseDates = pick("releaseDates");
  if (releaseDates) meta.releaseDates = releaseDates;
  const next = pick("nextEpisode");
  if (next) meta.nextEpisode = next;
  const last = pick("lastAirDate");
  if (last) meta.lastAirDate = last;
  const aired = all.find(
    (f) => f.episodeAirDates && Object.keys(f.episodeAirDates).length > 0,
  )?.episodeAirDates;
  return {
    meta,
    ...(abs ? { absoluteByEpisode: abs } : {}),
    ...(aired ? { episodeAirDates: aired } : {}),
    sources: all.map((f) => f.source),
  };
}
