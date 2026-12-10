/**
 * Fixed TMDB lookups for the manifest's option lists: genre names ↔ TMDB genre ids and
 * "By Language" names → ISO 639-1 codes. TMDB's genre ids are stable, so these are constants
 * (no /genre/*\/list call, no cache): the manifest's English option names are the keys, and
 * previews carry the same English names so a genre link lands on a Discover option.
 */
import {
  LANGUAGE_OPTIONS,
  TMDB_MOVIE_GENRES,
  TMDB_SERIES_GENRES,
  type BrowseType,
} from "@shared/browse.ts";

type MovieGenre = (typeof TMDB_MOVIE_GENRES)[number];
type SeriesGenre = (typeof TMDB_SERIES_GENRES)[number];
type Language = (typeof LANGUAGE_OPTIONS)[number];

export const MOVIE_GENRE_IDS: Record<MovieGenre, number> = {
  Action: 28,
  Adventure: 12,
  Animation: 16,
  Comedy: 35,
  Crime: 80,
  Documentary: 99,
  Drama: 18,
  Family: 10751,
  Fantasy: 14,
  History: 36,
  Horror: 27,
  Music: 10402,
  Mystery: 9648,
  Romance: 10749,
  "Science Fiction": 878,
  "TV Movie": 10770,
  Thriller: 53,
  War: 10752,
  Western: 37,
};

export const SERIES_GENRE_IDS: Record<SeriesGenre, number> = {
  "Action & Adventure": 10759,
  Animation: 16,
  Comedy: 35,
  Crime: 80,
  Documentary: 99,
  Drama: 18,
  Family: 10751,
  Kids: 10762,
  Mystery: 9648,
  News: 10763,
  Reality: 10764,
  "Sci-Fi & Fantasy": 10765,
  Soap: 10766,
  Talk: 10767,
  "War & Politics": 10768,
  Western: 37,
};

/** TMDB `with_original_language` codes (TMDB files Cantonese under "cn"). */
export const LANGUAGE_CODES: Record<Language, string> = {
  English: "en",
  Japanese: "ja",
  Korean: "ko",
  Chinese: "zh",
  Cantonese: "cn",
  Hindi: "hi",
  Tamil: "ta",
  Telugu: "te",
  Malayalam: "ml",
  Spanish: "es",
  French: "fr",
  German: "de",
  Italian: "it",
  Portuguese: "pt",
  Russian: "ru",
  Turkish: "tr",
  Thai: "th",
  Indonesian: "id",
  Arabic: "ar",
  Polish: "pl",
  Dutch: "nl",
  Swedish: "sv",
  Danish: "da",
  Norwegian: "no",
  Finnish: "fi",
};

const idTable = (type: BrowseType): Record<string, number> =>
  type === "movie" ? MOVIE_GENRE_IDS : SERIES_GENRE_IDS;

const nameTables = {
  movie: new Map(Object.entries(MOVIE_GENRE_IDS).map(([name, id]) => [id, name])),
  series: new Map(Object.entries(SERIES_GENRE_IDS).map(([name, id]) => [id, name])),
};

/** The TMDB genre id of a manifest genre option, or null when the type has no such genre. */
export function genreId(type: BrowseType, name: string): number | null {
  return Object.hasOwn(idTable(type), name) ? (idTable(type)[name] ?? null) : null;
}

/** English genre names of TMDB genre ids (unknown ids are left out). */
export function genreNames(type: BrowseType, ids: readonly number[] | undefined): string[] {
  const table = nameTables[type];
  const out: string[] = [];
  for (const id of ids ?? []) {
    const name = table.get(id);
    if (name) out.push(name);
  }
  return out;
}

/** The ISO 639-1 code of a "By Language" option, or null. */
export function languageCode(name: string): string | null {
  return Object.hasOwn(LANGUAGE_CODES, name) ? (LANGUAGE_CODES[name as Language] ?? null) : null;
}
