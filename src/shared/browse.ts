/**
 * Browse: the catalogs, search and display metadata FlareStream serves next to streams.
 * Shared between the Worker (manifest, catalog/meta routing) and the admin UI (settings).
 *
 * The catalog registry is FROZEN: Stremio snapshots an addon's manifest at install and never
 * refetches it, so a catalog id added later is invisible to Stremio users until they
 * reinstall. Adding, removing, renaming or reordering an entry is a manifest change that needs
 * the owner's sign-off. Settings never change the manifest; they only make a catalog answer an
 * empty list (hidden on the home board by every client).
 *
 * This file is a contract: extend it additively.
 */
import { z } from "zod";
import { listSlotProblem } from "./list-refs.ts";

export const BROWSE_TYPES = ["movie", "series"] as const;
export type BrowseType = (typeof BROWSE_TYPES)[number];

/**
 * Where a catalog shows:
 * - home: no required extra; on the home board (optional genre filter in Discover)
 * - discover: a required `genre` with options; Discover only
 * - search: a required `search`; search results only
 */
export const CATALOG_PLACEMENTS = ["home", "discover", "search"] as const;
export type CatalogPlacement = (typeof CATALOG_PLACEMENTS)[number];

/** Worker module folder (src/worker/browse/<provider>/) that serves the catalog. */
export const CATALOG_PROVIDERS = ["library", "lists", "tmdb", "anime", "misc"] as const;
export type CatalogProviderName = (typeof CATALOG_PROVIDERS)[number];

/** Worker secrets a catalog may depend on. */
export const BROWSE_SECRETS = ["TMDB_API_KEY", "MAL_CLIENT_ID", "MDBLIST_API_KEY"] as const;
export type BrowseSecret = (typeof BROWSE_SECRETS)[number];

/** One manifest extra (Stremio `extra[]` object form; never the legacy string form). */
export interface CatalogExtra {
  name: "genre" | "search" | "skip";
  isRequired?: boolean;
  options?: string[];
}

export interface CatalogDef {
  id: string;
  type: BrowseType;
  /** fixed English row name (never renamed after release: Nuvio TV keys hidden rows by it) */
  name: string;
  placement: CatalogPlacement;
  provider: CatalogProviderName;
  /**
   * genre options (required for discover, optional filter for home); "years": yearOptions();
   * absent: no genre extra
   */
  genres?: readonly string[] | "years";
  /** offers `skip` paging */
  paged: boolean;
  /** secret without which the catalog is always empty */
  requires?: BrowseSecret;
  /** secret that improves the catalog (it works without it) */
  improvedBy?: BrowseSecret;
  /** list slot number (1..LIST_SLOTS): empty until bound in settings */
  slot?: number;
  /** on when the settings say nothing (list slots: only once bound) */
  defaultOn: boolean;
  /** one-line admin UI description */
  description: string;
}

// ----- option lists (fixed: they are part of the manifest) -----

/** TMDB movie genres (English names; the TMDB provider maps them to genre ids). */
export const TMDB_MOVIE_GENRES = [
  "Action",
  "Adventure",
  "Animation",
  "Comedy",
  "Crime",
  "Documentary",
  "Drama",
  "Family",
  "Fantasy",
  "History",
  "Horror",
  "Music",
  "Mystery",
  "Romance",
  "Science Fiction",
  "TV Movie",
  "Thriller",
  "War",
  "Western",
] as const;

/** TMDB TV genres (English names). Several contain "&": extras must be percent-decoded once. */
export const TMDB_SERIES_GENRES = [
  "Action & Adventure",
  "Animation",
  "Comedy",
  "Crime",
  "Documentary",
  "Drama",
  "Family",
  "Kids",
  "Mystery",
  "News",
  "Reality",
  "Sci-Fi & Fantasy",
  "Soap",
  "Talk",
  "War & Politics",
  "Western",
] as const;

/** Anime genres (as MyAnimeList and Kitsu both carry them, adult genre left out). */
export const ANIME_GENRES = [
  "Action",
  "Adventure",
  "Comedy",
  "Drama",
  "Ecchi",
  "Fantasy",
  "Horror",
  "Mahou Shoujo",
  "Mecha",
  "Music",
  "Mystery",
  "Psychological",
  "Romance",
  "Sci-Fi",
  "Slice of Life",
  "Sports",
  "Supernatural",
  "Thriller",
] as const;

/** "By Language" options: original language of the title. */
export const LANGUAGE_OPTIONS = [
  "English",
  "Japanese",
  "Korean",
  "Chinese",
  "Cantonese",
  "Hindi",
  "Tamil",
  "Telugu",
  "Malayalam",
  "Spanish",
  "French",
  "German",
  "Italian",
  "Portuguese",
  "Russian",
  "Turkish",
  "Thai",
  "Indonesian",
  "Arabic",
  "Polish",
  "Dutch",
  "Swedish",
  "Danish",
  "Norwegian",
  "Finnish",
] as const;

/** "Streaming Services" options; the region comes from settings. */
export const STREAMING_SERVICES = [
  "Netflix",
  "Prime Video",
  "Disney+",
  "Max",
  "Apple TV+",
  "Hulu",
  "Paramount+",
  "Peacock",
  "Crunchyroll",
  "MUBI",
  "Shudder",
  "AMC+",
] as const;

/** "Airing Tonight" countries (ISO 3166-1 alpha-2); absent genre = the settings region. */
export const SCHEDULE_COUNTRIES = ["US", "GB", "CA", "AU", "JP", "KR", "DE", "FR"] as const;

/** "IMDb Top" options: "All" first (Stremio's Discover opens on the first option). */
export const IMDB_TOP_GENRES = [
  "All",
  "Action",
  "Adventure",
  "Animation",
  "Biography",
  "Comedy",
  "Crime",
  "Documentary",
  "Drama",
  "Family",
  "Fantasy",
  "History",
  "Horror",
  "Mystery",
  "Romance",
  "Sci-Fi",
  "Sport",
  "Thriller",
  "War",
  "Western",
] as const;

/** Oldest year offered by "By Year". */
export const FIRST_YEAR = 1920;

/** "By Year" options: the current year down to FIRST_YEAR (newest first). */
export function yearOptions(now: number): string[] {
  const out: string[] = [];
  for (let y = new Date(now).getUTCFullYear(); y >= FIRST_YEAR; y--) out.push(String(y));
  return out;
}

/** The genre options a catalog offers at time `now` (empty: no genre extra). */
export function catalogGenres(def: CatalogDef, now: number): readonly string[] {
  if (def.genres === "years") return yearOptions(now);
  return def.genres ?? [];
}

// ----- the registry (manifest order = this order) -----

export const LIBRARY_CATALOG_ID = "fslib-library";
export const LIST_SLOTS = 3;

const genresFor = (type: BrowseType) => (type === "movie" ? TMDB_MOVIE_GENRES : TMDB_SERIES_GENRES);

function pair(
  id: string,
  names: Record<BrowseType, string>,
  rest: Omit<CatalogDef, "id" | "type" | "name">,
): CatalogDef[] {
  return BROWSE_TYPES.map((type) => ({ id, type, name: names[type], ...rest }));
}

function tmdbHome(id: string, names: Record<BrowseType, string>, description: string) {
  return BROWSE_TYPES.map((type): CatalogDef => ({
    id,
    type,
    name: names[type],
    placement: "home",
    provider: "tmdb",
    genres: genresFor(type),
    paged: true,
    requires: "TMDB_API_KEY",
    defaultOn: true,
    description,
  }));
}

function tmdbOne(id: string, type: BrowseType, name: string, description: string): CatalogDef {
  return {
    id,
    type,
    name,
    placement: "home",
    provider: "tmdb",
    genres: genresFor(type),
    paged: true,
    requires: "TMDB_API_KEY",
    defaultOn: true,
    description,
  };
}

function anime(
  id: string,
  type: BrowseType,
  name: string,
  description: string,
  improvedBy?: BrowseSecret,
): CatalogDef {
  return {
    id,
    type,
    name,
    placement: "home",
    provider: "anime",
    genres: ANIME_GENRES,
    paged: true,
    ...(improvedBy ? { improvedBy } : {}),
    defaultOn: true,
    description,
  };
}

function discover(
  id: string,
  provider: CatalogProviderName,
  genres: Record<BrowseType, readonly string[] | "years">,
  names: Record<BrowseType, string>,
  description: string,
  requires?: BrowseSecret,
): CatalogDef[] {
  return BROWSE_TYPES.map((type) => ({
    id,
    type,
    name: names[type],
    placement: "discover" as const,
    provider,
    genres: genres[type],
    paged: true,
    ...(requires ? { requires } : {}),
    defaultOn: true,
    description,
  }));
}

function search(
  id: string,
  provider: CatalogProviderName,
  names: Record<BrowseType, string>,
  description: string,
  requires?: BrowseSecret,
): CatalogDef[] {
  return pair(id, names, {
    placement: "search",
    provider,
    paged: true,
    ...(requires ? { requires } : {}),
    defaultOn: true,
    description,
  });
}

const slots: CatalogDef[] = [];
for (let n = 1; n <= LIST_SLOTS; n++) {
  slots.push(
    ...pair(
      `fs.list.${n}`,
      { movie: `My List ${n}`, series: `My List ${n}` },
      {
        placement: "home",
        provider: "lists",
        paged: true,
        slot: n,
        defaultOn: false,
        description: `A list bound in settings (MDBList list, TMDB list, collection or discover query).`,
      },
    ),
  );
}

/**
 * Every catalog in the manifest, in manifest order (owner sign-off 2026-12-10).
 *
 * The first two must always have items with a backdrop: Nuvio builds its home hero banner
 * from the first two catalogs only, so an unbound (empty) list slot up front blanks it. The
 * list slots therefore come after the TMDB, anime and schedule rows.
 */
export const CATALOGS: readonly CatalogDef[] = [
  ...tmdbHome(
    "fs.tmdb.trending",
    { movie: "Trending Movies", series: "Trending Series" },
    "TMDB trending this week.",
  ),
  ...tmdbHome(
    "fs.tmdb.popular",
    { movie: "Popular Movies", series: "Popular Series" },
    "TMDB most popular.",
  ),
  ...tmdbHome(
    "fs.tmdb.top_rated",
    { movie: "Top Rated Movies", series: "Top Rated Series" },
    "TMDB highest rated (well-voted titles only).",
  ),
  tmdbOne("fs.tmdb.now_playing", "movie", "Now Playing", "In cinemas now in your region."),
  tmdbOne("fs.tmdb.upcoming", "movie", "Upcoming", "Coming to cinemas in your region."),
  tmdbOne("fs.tmdb.airing_today", "series", "Airing Today", "Episodes airing today."),
  tmdbOne("fs.tmdb.on_the_air", "series", "On the Air", "Series airing in the next week."),
  anime("fs.anime.trending", "series", "Anime: Trending", "Trending anime right now."),
  anime(
    "fs.anime.airing",
    "series",
    "Anime: Airing Now",
    "Anime currently airing.",
    "MAL_CLIENT_ID",
  ),
  anime("fs.anime.season", "series", "Anime: This Season", "This season's anime.", "MAL_CLIENT_ID"),
  anime("fs.anime.top", "series", "Anime: Top", "Highest rated anime series.", "MAL_CLIENT_ID"),
  anime(
    "fs.anime.top",
    "movie",
    "Anime: Top Movies",
    "Highest rated anime films.",
    "MAL_CLIENT_ID",
  ),
  anime("fs.anime.upcoming", "series", "Anime: Upcoming", "Anime announced for next season."),
  {
    id: "fs.tvmaze.schedule",
    type: "series",
    name: "Airing Tonight",
    placement: "home",
    provider: "misc",
    genres: SCHEDULE_COUNTRIES,
    paged: false,
    defaultOn: true,
    description:
      "Tonight's TV schedule (TVmaze) for your region; pick another country in Discover.",
  },
  ...slots,
  ...pair(
    LIBRARY_CATALOG_ID,
    { movie: "Debrid library", series: "Debrid library" },
    {
      placement: "home",
      provider: "library",
      paged: true,
      defaultOn: true,
      description: "Finished downloads on the addon's debrid account (the libraryCatalog switch).",
    },
  ),
  ...discover(
    "fs.tmdb.genre",
    "tmdb",
    { movie: TMDB_MOVIE_GENRES, series: TMDB_SERIES_GENRES },
    { movie: "By Genre", series: "By Genre" },
    "TMDB titles of one genre, most popular first.",
    "TMDB_API_KEY",
  ),
  ...discover(
    "fs.tmdb.year",
    "tmdb",
    { movie: "years", series: "years" },
    { movie: "By Year", series: "By Year" },
    "TMDB titles released in one year, most popular first.",
    "TMDB_API_KEY",
  ),
  ...discover(
    "fs.tmdb.language",
    "tmdb",
    { movie: LANGUAGE_OPTIONS, series: LANGUAGE_OPTIONS },
    { movie: "By Language", series: "By Language" },
    "TMDB titles by original language, most popular first.",
    "TMDB_API_KEY",
  ),
  ...discover(
    "fs.tmdb.services",
    "tmdb",
    { movie: STREAMING_SERVICES, series: STREAMING_SERVICES },
    { movie: "Streaming Services", series: "Streaming Services" },
    "What a streaming service offers in your region.",
    "TMDB_API_KEY",
  ),
  ...discover(
    "fs.imdb.top",
    "misc",
    { movie: IMDB_TOP_GENRES, series: IMDB_TOP_GENRES },
    { movie: "IMDb Top", series: "IMDb Top" },
    "IMDb Top 250 in rank order (MDBList); without MDBLIST_API_KEY, Cinemeta's popular titles.",
  ).map((d): CatalogDef => ({ ...d, improvedBy: "MDBLIST_API_KEY" })),
  ...search(
    "fs.search",
    "tmdb",
    { movie: "Movies", series: "Series" },
    "TMDB title search.",
    "TMDB_API_KEY",
  ),
  ...search(
    "fs.anime.search",
    "anime",
    { movie: "Anime Movies", series: "Anime Series" },
    "Anime title search.",
  ),
  ...search(
    "fs.people.search",
    "tmdb",
    { movie: "Movies by Person", series: "Series by Person" },
    "Titles of the best-matching actor or director.",
    "TMDB_API_KEY",
  ),
];

/** Settings key of one catalog row ("movie/fs.tmdb.trending"). */
export const catalogKey = (type: BrowseType, id: string) => `${type}/${id}`;

export function findCatalog(type: string, id: string): CatalogDef | undefined {
  return CATALOGS.find((c) => c.type === type && c.id === id);
}

// ----- settings -----

export const LIST_SOURCES = ["mdblist", "tmdb-list", "tmdb-collection", "tmdb-discover"] as const;
export type ListSource = (typeof LIST_SOURCES)[number];

export const listSlotSchema = z.object({
  slot: z.number().int().min(1).max(LIST_SLOTS),
  type: z.enum(BROWSE_TYPES),
  source: z.enum(LIST_SOURCES),
  /** list id/URL, collection id, or discover query string */
  ref: z.string().trim().min(1).max(500),
  sort: z.string().trim().max(40).optional(),
});
export type ListSlot = z.infer<typeof listSlotSchema>;

/** Each slot bound once, every reference parseable for its source (src/shared/list-refs.ts). */
function checkSlots(slots: ListSlot[], ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  slots.forEach((s, i) => {
    const key = `${s.type}/${s.slot}`;
    if (seen.has(key)) {
      ctx.addIssue({ code: "custom", path: [i, "slot"], message: `${key} is bound twice.` });
    }
    seen.add(key);
    const problem = listSlotProblem(s);
    if (problem) ctx.addIssue({ code: "custom", path: [i, "ref"], message: problem });
  });
}

export const ART_SOURCES = ["fanart", "tmdb"] as const;
/** Ratings the description line can show (from MDBList), in the order a person picks them. */
export const RATING_SOURCES = [
  "imdb",
  "tomatoes",
  "audience",
  "metacritic",
  "letterboxd",
  "tmdb",
  "trakt",
  "rogerebert",
  "mal",
] as const;
export type RatingSource = (typeof RATING_SOURCES)[number];
/** anime search engines (a stored "anilist", from before AniList was dropped, reads as "mal") */
export const ANIME_SEARCH_ENGINES = ["mal", "kitsu"] as const;
export const EPISODE_ORDERS = ["tmdb", "tvdb"] as const;
/** US-style certification cap for catalogs (the TMDB provider maps it per type). */
export const CERTIFICATIONS = ["G", "PG", "PG-13", "R", "NC-17"] as const;

export const browseSettingsSchema = z.object({
  /** TMDB language, e.g. "en-US" */
  language: z
    .string()
    .regex(/^[a-z]{2}(-[A-Z]{2})?$/)
    .optional(),
  /** ISO 3166-1 alpha-2: streaming services, release dates, certifications, schedule */
  region: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  /** per-row switches by catalogKey(); absent = the registry default */
  catalogs: z
    .record(z.string().max(80), z.boolean())
    .refine((r) => Object.keys(r).length <= 200, "too many catalog switches")
    .optional(),
  slots: z
    .array(listSlotSchema)
    .max(LIST_SLOTS * BROWSE_TYPES.length)
    .superRefine(checkSlots)
    .optional(),
  /** serve meta for non-library ids (off: 404, so clients fall back to Cinemeta) */
  meta: z.boolean().optional(),
  art: z
    .object({
      logo: z.enum(ART_SOURCES).optional(),
      background: z.enum(ART_SOURCES).optional(),
      poster: z.enum(ART_SOURCES).optional(),
    })
    .optional(),
  englishArtOnly: z.boolean().optional(),
  /** "IMDb 8.1 · RT 94%" line in descriptions (needs MDBLIST_API_KEY) */
  ratingsLine: z.boolean().optional(),
  /** which ratings the line shows, in this order (absent = the default set) */
  ratingSources: z.array(z.enum(RATING_SOURCES)).max(RATING_SOURCES.length).optional(),
  includeAdult: z.boolean().optional(),
  maxCertification: z.enum(CERTIFICATIONS).optional(),
  hideUnreleased: z.boolean().optional(),
  animeSearch: z.enum(ANIME_SEARCH_ENGINES).optional(),
  episodeOrder: z.enum(EPISODE_ORDERS).optional(),
  /** cast members in meta */
  castCount: z.number().int().min(0).max(50).optional(),
});
export type BrowseSettings = z.infer<typeof browseSettingsSchema>;

/** Settings with every default filled in. */
export interface ResolvedBrowse {
  language: string;
  region: string;
  catalogs: Record<string, boolean>;
  slots: ListSlot[];
  meta: boolean;
  art: { logo: "fanart" | "tmdb"; background: "fanart" | "tmdb"; poster: "fanart" | "tmdb" };
  englishArtOnly: boolean;
  ratingsLine: boolean;
  ratingSources: RatingSource[];
  includeAdult: boolean;
  maxCertification: (typeof CERTIFICATIONS)[number] | null;
  hideUnreleased: boolean;
  animeSearch: (typeof ANIME_SEARCH_ENGINES)[number];
  episodeOrder: (typeof EPISODE_ORDERS)[number];
  castCount: number;
}

export const BROWSE_DEFAULTS: ResolvedBrowse = {
  language: "en-US",
  region: "US",
  catalogs: {},
  slots: [],
  meta: true,
  art: { logo: "fanart", background: "fanart", poster: "tmdb" },
  englishArtOnly: false,
  ratingsLine: true,
  ratingSources: ["imdb", "tomatoes", "metacritic", "letterboxd"],
  includeAdult: false,
  maxCertification: null,
  hideUnreleased: false,
  animeSearch: "mal",
  episodeOrder: "tmdb",
  castCount: 15,
};

/**
 * A stored browse block with values from before a change read as today's, ahead of parsing
 * (a stored anime search engine "anilist" becomes "mal").
 */
export function upgradeStoredBrowse(browse: unknown): unknown {
  if (typeof browse !== "object" || browse === null) return browse;
  const b = browse as Record<string, unknown>;
  return b.animeSearch === "anilist" ? { ...b, animeSearch: "mal" } : browse;
}

export function resolveBrowse(s: BrowseSettings | undefined): ResolvedBrowse {
  const d = BROWSE_DEFAULTS;
  return {
    language: s?.language ?? d.language,
    region: s?.region ?? d.region,
    catalogs: { ...s?.catalogs },
    slots: [...(s?.slots ?? [])],
    meta: s?.meta ?? d.meta,
    art: { ...d.art, ...s?.art },
    englishArtOnly: s?.englishArtOnly ?? d.englishArtOnly,
    ratingsLine: s?.ratingsLine ?? d.ratingsLine,
    ratingSources: [...new Set(s?.ratingSources ?? d.ratingSources)],
    includeAdult: s?.includeAdult ?? d.includeAdult,
    maxCertification: s?.maxCertification ?? d.maxCertification,
    hideUnreleased: s?.hideUnreleased ?? d.hideUnreleased,
    animeSearch: s?.animeSearch === "kitsu" ? "kitsu" : d.animeSearch,
    episodeOrder: s?.episodeOrder ?? d.episodeOrder,
    castCount: s?.castCount ?? d.castCount,
  };
}

/** The list bound to a slot catalog, if any. */
export function slotBinding(
  b: ResolvedBrowse,
  type: BrowseType,
  slot: number,
): ListSlot | undefined {
  return b.slots.find((s) => s.type === type && s.slot === slot);
}

/**
 * Whether a (non-library) catalog row is on: a list slot only once bound (and not switched
 * off), every other row by its switch, else the registry default.
 */
export function catalogEnabled(b: ResolvedBrowse, def: CatalogDef): boolean {
  const sw = b.catalogs[catalogKey(def.type, def.id)];
  if (def.slot !== undefined)
    return sw !== false && slotBinding(b, def.type, def.slot) !== undefined;
  return sw ?? def.defaultOn;
}
