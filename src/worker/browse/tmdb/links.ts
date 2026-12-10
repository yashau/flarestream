/**
 * Meta links (IMDb, share, genres → our Discover catalog, people → Stremio search) and the
 * per-request finish of a cached TMDB meta.
 *
 * The built meta is cached in KV by language, type and id only, and shared by every addon. So
 * nothing addon-specific may be in it: genre links carry a placeholder that `finalizeMeta`
 * turns into a link to this addon's own Discover catalog (its manifest URL holds the token),
 * and the region's certification and the cast count are picked per request too.
 */
import { TMDB_MOVIE_GENRES, TMDB_SERIES_GENRES, type BrowseType } from "@shared/browse.ts";
import type { Enricher, MetaDetail, MetaLink, PersonCredit } from "../types.ts";

/** the Discover catalog genre links open */
export const GENRE_CATALOG_ID = "fs.tmdb.genre";
/** genre link url in a cached meta: "fs-genre:<type>/<English genre name>" */
export const GENRE_LINK_PREFIX = "fs-genre:";

/** TMDB genre id → the English name our Discover catalog lists (ids are stable). */
const MOVIE_GENRE_IDS: Record<number, (typeof TMDB_MOVIE_GENRES)[number]> = {
  28: "Action",
  12: "Adventure",
  16: "Animation",
  35: "Comedy",
  80: "Crime",
  99: "Documentary",
  18: "Drama",
  10751: "Family",
  14: "Fantasy",
  36: "History",
  27: "Horror",
  10402: "Music",
  9648: "Mystery",
  10749: "Romance",
  878: "Science Fiction",
  10770: "TV Movie",
  53: "Thriller",
  10752: "War",
  37: "Western",
};

const SERIES_GENRE_IDS: Record<number, (typeof TMDB_SERIES_GENRES)[number]> = {
  10759: "Action & Adventure",
  16: "Animation",
  35: "Comedy",
  80: "Crime",
  99: "Documentary",
  18: "Drama",
  10751: "Family",
  10762: "Kids",
  9648: "Mystery",
  10763: "News",
  10764: "Reality",
  10765: "Sci-Fi & Fantasy",
  10766: "Soap",
  10767: "Talk",
  10768: "War & Politics",
  37: "Western",
};

export function englishGenre(type: BrowseType, id: number | undefined): string | undefined {
  if (typeof id !== "number") return undefined;
  return type === "movie" ? MOVIE_GENRE_IDS[id] : SERIES_GENRE_IDS[id];
}

/** Genre links (shown name: the localized one) with placeholder urls. */
export function genreLinks(
  type: BrowseType,
  genres: readonly { id?: number; name?: string }[] | undefined,
): MetaLink[] {
  const out: MetaLink[] = [];
  for (const g of genres ?? []) {
    const english = englishGenre(type, g.id);
    const name = g.name?.trim() || english;
    if (english && name) {
      out.push({ name, category: "Genres", url: `${GENRE_LINK_PREFIX}${type}/${english}` });
    }
  }
  return out;
}

const search = (name: string) => `stremio:///search?search=${encodeURIComponent(name)}`;

function peopleLinks(category: string, people: readonly PersonCredit[] | undefined): MetaLink[] {
  return (people ?? []).map((p) => ({ name: p.name, category, url: search(p.name) }));
}

function slug(name: string): string {
  return name.toLowerCase().trim().replace(/\s+/g, "-");
}

export function metaLinks(opts: {
  type: BrowseType;
  name: string;
  imdbId: string | undefined;
  genres: readonly { id?: number; name?: string }[] | undefined;
  cast?: readonly PersonCredit[];
  directors?: readonly PersonCredit[];
  writers?: readonly PersonCredit[];
}): MetaLink[] {
  const links: MetaLink[] = [];
  if (opts.imdbId) {
    links.push({ name: "IMDb", category: "imdb", url: `https://imdb.com/title/${opts.imdbId}` });
    links.push({
      name: opts.name,
      category: "share",
      url: `https://www.strem.io/s/${opts.type}/${encodeURIComponent(slug(opts.name))}-${opts.imdbId.slice(2)}`,
    });
  }
  links.push(...genreLinks(opts.type, opts.genres));
  links.push(...peopleLinks("Cast", opts.cast));
  links.push(...peopleLinks("Directors", opts.directors));
  links.push(...peopleLinks("Writers", opts.writers));
  return links;
}

/** Stremio Discover deep link to one genre of this addon's genre catalog. */
export function discoverUrl(manifestUrl: string, type: string, genre: string): string {
  return `stremio:///discover/${encodeURIComponent(manifestUrl)}/${type}/${GENRE_CATALOG_ID}?genre=${encodeURIComponent(genre)}`;
}

/**
 * Per-request finish: certification for the region (US as fallback), the cast trimmed to the
 * castCount setting, genre placeholders → this addon's Discover links. Never mutates `meta`.
 */
export function finalizeMeta(
  meta: MetaDetail,
  settings: { region: string; castCount: number },
  manifestUrl: string,
): MetaDetail {
  const out: MetaDetail = { ...meta };
  const extras = meta.app_extras ? { ...meta.app_extras } : undefined;
  const certs = extras?.certifications;
  if (extras && certs) {
    const local = certs[settings.region];
    const us = certs.US;
    const age = local ?? us;
    if (age) out.ageRating = age;
    if (us ?? local) extras.certification = us ?? local;
    if (local) extras.certificationLocal = local;
    else delete extras.certificationLocal;
  }
  let keptCast: Set<string> | null = null;
  if (extras?.cast) {
    extras.cast = extras.cast.slice(0, settings.castCount);
    keptCast = new Set(extras.cast.map((p) => p.name));
  }
  if (meta.cast) out.cast = meta.cast.slice(0, settings.castCount);
  if (extras) out.app_extras = extras;
  if (meta.links) {
    out.links = meta.links.flatMap((l) => {
      if (l.url.startsWith(GENRE_LINK_PREFIX)) {
        const rest = l.url.slice(GENRE_LINK_PREFIX.length);
        const slash = rest.indexOf("/");
        if (!manifestUrl || slash < 0) return [];
        return [
          { ...l, url: discoverUrl(manifestUrl, rest.slice(0, slash), rest.slice(slash + 1)) },
        ];
      }
      if (l.category === "Cast" && keptCast && !keptCast.has(l.name)) return [];
      return [l];
    });
  }
  return out;
}

/** Runs first among the enrichers (the tmdb folder comes before art and ratings). */
export const tmdbFinalizer: Enricher = {
  name: "tmdb-finalize",
  enrich: async (meta, _q, ctx) => finalizeMeta(meta, ctx.settings, ctx.manifestUrl),
};
