/**
 * Shared TMDB → Stremio mappers for movie and series meta: response shapes, language-picked
 * artwork, trailers, credits, certifications, translations and date/runtime formatting.
 * Pure functions: no I/O.
 */
import type { MetaDetail, PersonCredit, Trailer, TrailerStream } from "../types.ts";
import { tmdbImage } from "./api.ts";

export const POSTER_SIZE = "w500";
export const BACKGROUND_SIZE = "w1280";
export const LOGO_SIZE = "w500";
export const STILL_SIZE = "w500";
export const PROFILE_SIZE = "w276_and_h350_face";
/** most people kept in a built meta (the castCount setting trims per request) */
export const MAX_CAST = 50;
const MAX_CREW = 10;
const MAX_TRAILERS = 10;

export interface TmdbImage {
  file_path?: string | null;
  iso_639_1?: string | null;
  vote_average?: number;
}

export interface TmdbImages {
  posters?: TmdbImage[];
  backdrops?: TmdbImage[];
  logos?: TmdbImage[];
}

export interface TmdbVideo {
  key?: string;
  name?: string;
  site?: string;
  type?: string;
  official?: boolean;
  iso_639_1?: string | null;
}

export interface TmdbPerson {
  id?: number;
  name?: string;
  profile_path?: string | null;
  character?: string;
  job?: string;
  department?: string;
  order?: number;
}

export interface TmdbCredits {
  cast?: TmdbPerson[];
  crew?: TmdbPerson[];
}

export interface TmdbTranslation {
  iso_639_1?: string;
  iso_3166_1?: string;
  data?: { title?: string; name?: string; overview?: string } | null;
}

export interface TmdbNamed {
  id?: number;
  name?: string;
  english_name?: string;
  iso_3166_1?: string;
}

/** Fields movie and TV details share (with the appends both ask for). */
export interface TmdbDetailsBase {
  id: number;
  overview?: string | null;
  tagline?: string | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  homepage?: string | null;
  status?: string | null;
  original_language?: string | null;
  genres?: TmdbNamed[];
  production_countries?: TmdbNamed[];
  spoken_languages?: TmdbNamed[];
  images?: TmdbImages;
  videos?: { results?: TmdbVideo[] };
  credits?: TmdbCredits;
  external_ids?: { imdb_id?: string | null; tvdb_id?: number | null };
  translations?: { translations?: TmdbTranslation[] };
}

/** ISO 639-1 part of a TMDB language tag ("de-DE" → "de"). */
export const langCode = (language: string) => language.split("-")[0]?.toLowerCase() || "en";

/** include_image_language / include_video_language value: user language, English, textless. */
export function mediaLanguages(language: string): string {
  return [...new Set([langCode(language), "en", "null"])].join(",");
}

/**
 * The image to show: the user's language, then English, then the original language, then
 * any tagged one, then the first. TMDB lists images best-voted first.
 */
export function pickImage(
  images: readonly TmdbImage[] | undefined,
  language: string,
  originalLanguage?: string | null,
): TmdbImage | undefined {
  const list = (images ?? []).filter((i) => i.file_path);
  const lang = langCode(language);
  const by = (code: string | null | undefined) =>
    code ? list.find((i) => i.iso_639_1 === code) : undefined;
  return (
    by(lang) ??
    by("en") ??
    by(originalLanguage) ??
    list.find((i) => i.iso_639_1 && i.iso_639_1 !== "xx") ??
    list[0]
  );
}

/** Background: a textless backdrop when there is one, else the main backdrop. */
export function pickBackground(d: TmdbDetailsBase): string | undefined {
  const textless = (d.images?.backdrops ?? []).find((i) => !i.iso_639_1 && i.file_path);
  return tmdbImage(textless?.file_path ?? d.backdrop_path, BACKGROUND_SIZE);
}

export function pickLogo(d: TmdbDetailsBase, language: string): string | undefined {
  const logo = pickImage(d.images?.logos, language, d.original_language);
  return tmdbImage(logo?.file_path, LOGO_SIZE);
}

/** YouTube trailers in the user's language, else English, else any language. */
export function trailersOf(
  videos: readonly TmdbVideo[] | undefined,
  language: string,
): { trailers: Trailer[]; trailerStreams: TrailerStream[] } {
  const all = (videos ?? []).filter((v) => v.site === "YouTube" && v.type === "Trailer" && v.key);
  const lang = langCode(language);
  const mine = all.filter((v) => v.iso_639_1 === lang);
  const english = all.filter((v) => v.iso_639_1 === "en");
  const chosen = (mine.length > 0 ? mine : english.length > 0 ? english : all)
    .toSorted((a, b) => Number(b.official === true) - Number(a.official === true))
    .slice(0, MAX_TRAILERS);
  return {
    trailers: chosen.map((v) => ({
      source: v.key as string,
      type: "Trailer",
      ...(v.name ? { name: v.name } : {}),
    })),
    trailerStreams: chosen.map((v) => ({ ytId: v.key as string, title: v.name || "Trailer" })),
  };
}

function person(p: TmdbPerson, character?: string): PersonCredit | null {
  const name = p.name?.trim();
  if (!name) return null;
  const photo = tmdbImage(p.profile_path, PROFILE_SIZE);
  return {
    name,
    ...(character ? { character } : {}),
    ...(photo ? { photo } : {}),
    ...(typeof p.id === "number" ? { tmdbId: p.id } : {}),
  };
}

function unique(people: (PersonCredit | null)[], max: number): PersonCredit[] {
  const seen = new Set<string>();
  const out: PersonCredit[] = [];
  for (const p of people) {
    if (!p || seen.has(p.name)) continue;
    seen.add(p.name);
    out.push(p);
    if (out.length >= max) break;
  }
  return out;
}

export function castOf(credits: TmdbCredits | undefined): PersonCredit[] {
  const cast = (credits?.cast ?? []).toSorted((a, b) => (a.order ?? 999) - (b.order ?? 999));
  return unique(
    cast.map((p) => person(p, p.character?.trim() || undefined)),
    MAX_CAST,
  );
}

export function directorsOf(credits: TmdbCredits | undefined): PersonCredit[] {
  return unique(
    (credits?.crew ?? []).filter((p) => p.job === "Director").map((p) => person(p, p.job)),
    MAX_CREW,
  );
}

/** The writing department (screenplay, story, novel, creator). */
export function writersOf(credits: TmdbCredits | undefined): PersonCredit[] {
  return unique(
    (credits?.crew ?? []).filter((p) => p.department === "Writing").map((p) => person(p, p.job)),
    MAX_CREW,
  );
}

/** The localized overview, else the English translation's (TMDB leaves untranslated ones empty). */
export function overviewOf(d: TmdbDetailsBase): string | undefined {
  const own = d.overview?.trim();
  if (own) return own;
  const en = (d.translations?.translations ?? []).find(
    (t) => t.iso_639_1 === "en" && t.data?.overview?.trim(),
  );
  return en?.data?.overview?.trim() || d.tagline?.trim() || undefined;
}

/** The localized title, else the English translation's, else the given fallback. */
export function titleOf(d: TmdbDetailsBase, own: string | undefined, original?: string | null) {
  const title = own?.trim();
  if (title) return title;
  const en = (d.translations?.translations ?? []).find(
    (t) => t.iso_639_1 === "en" && (t.data?.title?.trim() || t.data?.name?.trim()),
  );
  return (en?.data?.title || en?.data?.name)?.trim() || original?.trim() || "";
}

/** "YYYY-MM-DD" → ISO date-time anchored at noon UTC (the same calendar day everywhere). */
export function releasedOf(day: string | null | undefined): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day?.trim() ?? "");
  if (!m) return undefined;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

export const yearOf = (day: string | null | undefined) => /^(\d{4})/.exec(day ?? "")?.[1];

export function runtimeOf(minutes: number | null | undefined): string | undefined {
  return typeof minutes === "number" && minutes > 0 ? `${Math.round(minutes)} min` : undefined;
}

/** TMDB's spellings of "no rating" (treated as no certification). */
const UNRATED = new Set(["", "NR", "UR", "UNRATED", "NOT RATED", "N/A", "NONE"]);
const rated = (c: string | undefined) => !UNRATED.has(c?.trim().toUpperCase() ?? "");

export interface TmdbReleaseDates {
  results?: {
    iso_3166_1?: string;
    release_dates?: { certification?: string; type?: number; release_date?: string }[];
  }[];
}

/**
 * Movie certification per country: the newest rated theatrical release, else the newest rated
 * release of any kind (a reissue comes back unrated and must not erase the real rating).
 */
export function movieCertifications(rd: TmdbReleaseDates | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const country of rd?.results ?? []) {
    const code = country.iso_3166_1;
    if (!code || out[code]) continue;
    const dates = (country.release_dates ?? [])
      .filter((r) => rated(r.certification))
      .toSorted((a, b) => (b.release_date ?? "").localeCompare(a.release_date ?? ""));
    const pick = dates.find((r) => r.type === 3) ?? dates[0];
    if (pick?.certification) out[code] = pick.certification.trim();
  }
  return out;
}

export function tvCertifications(
  cr: { results?: { iso_3166_1?: string; rating?: string }[] } | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of cr?.results ?? []) {
    if (r.iso_3166_1 && rated(r.rating) && !out[r.iso_3166_1]) {
      out[r.iso_3166_1] = (r.rating as string).trim();
    }
  }
  return out;
}

const names = (list: TmdbNamed[] | undefined, english = false) =>
  (list ?? [])
    .map((x) => (english ? x.english_name || x.name : x.name)?.trim())
    .filter((x): x is string => !!x);

/** The fields movie and series meta fill the same way. */
export function commonFields(
  d: TmdbDetailsBase,
  language: string,
  certifications: Record<string, string>,
): Partial<MetaDetail> {
  const out: Partial<MetaDetail> = {};
  const description = overviewOf(d);
  const poster = tmdbImage(d.poster_path, POSTER_SIZE);
  const background = pickBackground(d);
  const logo = pickLogo(d, language);
  const genres = names(d.genres);
  const country = names(d.production_countries).join(", ");
  const spoken = names(d.spoken_languages, true).join(", ");
  if (description) out.description = description;
  if (poster) out.poster = poster;
  out.posterShape = "poster";
  if (background) out.background = background;
  if (logo) out.logo = logo;
  if (genres.length > 0) out.genres = genres;
  if (country) out.country = country;
  if (spoken) out.language = spoken;
  if (d.homepage?.trim()) out.website = d.homepage.trim();
  if (d.status?.trim()) out.status = d.status.trim();
  const { trailers, trailerStreams } = trailersOf(d.videos?.results, language);
  if (trailers.length > 0) {
    out.trailers = trailers;
    out.trailerStreams = trailerStreams;
  }
  const cast = castOf(d.credits);
  if (cast.length > 0) out.cast = cast.map((p) => p.name);
  out.app_extras = {
    ...(cast.length > 0 ? { cast } : {}),
    ...(Object.keys(certifications).length > 0 ? { certifications } : {}),
  };
  return out;
}

/** The IMDb id from external ids ("tt…" only). */
export function imdbIdOf(d: TmdbDetailsBase, fallback?: string | null): string | undefined {
  const id = d.external_ids?.imdb_id?.trim() || fallback?.trim();
  return id && /^tt\d+$/.test(id) ? id : undefined;
}
