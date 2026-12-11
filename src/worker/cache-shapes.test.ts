/**
 * Version enforcement for cached data. Each test stores a fixture built with EVERY field of
 * the cached type (Full<T>: optional fields required, nulls excluded), so adding, removing,
 * renaming or retyping a field forces the fixture to change, which changes its shape
 * fingerprint. A fingerprint is recorded per cache version below:
 *
 *   the cached data shape changed  ->  bump that cache's version and ADD a line for it.
 *
 * Never edit an existing line: a recorded version stands for the data written under it,
 * still sitting in KV. A pure formatting change needs no bump: pools hold data and are
 * formatted per request (pipeline.ts), so it applies without a search.
 *
 * Every cache key also carries the deployed version (lib/deploy-cache.ts), so a deploy never
 * reads what older code wrote. The shape versions still matter where one version meets data
 * of another shape: the state keys kept across deploys (DEPLOY_SURVIVING_KV_PREFIXES), and
 * local development, where every build runs as the one version "dev" over a persisted KV.
 */
import { describe, expect, it } from "vite-plus/test";
import {
  ANIME_IDS_PREFIX,
  type AnimeEntry,
  type BuiltMarker,
  type KitsuMapping,
} from "./anime/ids.ts";
import {
  BROWSE_CATALOG_EDGE_NS,
  META_KV_PREFIX,
  type CachedMeta as BrowseCachedMeta,
  type CachedPage as BrowseCachedPage,
} from "./browse/cache.ts";
import type { KitsuAnime, KitsuEpisode } from "./browse/anime/kitsu.ts";
import type { AnimeCredit } from "./browse/anime/kitsu.ts";
import type { MalDetails } from "./browse/anime/mal.ts";
import type { AnimePage } from "./browse/anime/catalogs.ts";
import { ANIME_KV_PREFIX, type DownMarker, type StoredEntry } from "./browse/anime/store.ts";
import { RATING_SOURCES } from "@shared/browse.ts";
import { MDBLIST_EDGE_NS, type MdblistItem } from "./browse/lists/mdblist.ts";
import { IMDB_ID_EDGE_NS, type TmdbItem } from "./browse/lists/tmdb-items.ts";
import { TMDB_LISTS_EDGE_NS } from "./browse/lists/tmdb-lists.ts";
import { TVMAZE_EDGE_NS } from "./browse/misc/tvmaze.ts";
import type { MetaDetail, MetaPreview } from "./browse/types.ts";
import { FANART_CACHE_PREFIX, type FanartArt } from "./browse/art/fanart.ts";
import type { ArtImage } from "./browse/art/pick.ts";
import { TMDB_ART_CACHE_PREFIX, type TmdbArt } from "./browse/art/tmdb.ts";
import type { StoredLookup } from "./browse/enrich.ts";
import { CINEMETA_CACHE_PREFIX, type CinemetaFacts } from "./browse/ratings/cinemeta.ts";
import {
  MDBLIST_CACHE_PREFIX,
  PAUSE_KEY,
  type MdblistRatings,
  type Scores,
} from "./browse/ratings/mdblist.ts";
import type {
  Availability,
  Candidate,
  DebridFile,
  MediaMeta,
  ParsedRelease,
  RankHints,
  SourceResult,
} from "./core/types.ts";
import { MAPPING_CACHE_PREFIX, type Mapping } from "./library/mapping.ts";
import { RD_FILES_CACHE_PREFIX } from "./library/rd-files.ts";
import {
  ANIMETOSHO_CACHE_PREFIX,
  type CachedPage as AnimetoshoPage,
} from "./sources/animetosho.ts";
import { COOLDOWN_CACHE_PREFIX, type Marker as CooldownMarker } from "./sources/cooldown.ts";
import { STALL_CACHE_PREFIX, type StallMarkers } from "./sources/stall.ts";
import { LIBRARY_CACHE_PREFIX, type LibraryItem } from "./sources/debrid-library.ts";
import { EZTV_CACHE_PREFIX, type EztvList } from "./sources/eztv.ts";
import { HINTS_CACHE_PREFIX } from "./sources/hints.ts";
import { KNABEN_CACHE_PREFIX, type CachedPage as KnabenPage } from "./sources/knaben.ts";
import { NEKOBT_CACHE_PREFIX, type NekoPage } from "./sources/nekobt.ts";
import { RUTOR_CACHE_PREFIX, type RutorRow } from "./sources/rutor.ts";
import { SEADEX_CACHE_PREFIX, type SeadexTorrent } from "./sources/seadex.ts";
import type { DisplaySize } from "./sources/size.ts";
import { STREMIO_ADDON_CACHE_PREFIX } from "./sources/stremio-addon.ts";
import { TOKYOTOSHO_CACHE_PREFIX } from "./sources/tokyotosho.ts";
import { TORRENT_DB_CACHE_PREFIX, type TorrentDbEntry } from "./sources/torrent-db.ts";
import { TORRENTS_CSV_CACHE_PREFIX } from "./sources/torrents-csv.ts";
import type { SearchCap, TorznabCaps } from "./sources/torznab-xml.ts";
import { TORZNAB_CAPS_CACHE_PREFIX } from "./sources/torznab.ts";
import { YTS_CACHE_PREFIX } from "./sources/yts.ts";
import { LINK_CACHE_PREFIX, type CachedLink } from "./debrid/common.ts";
import { BUDGET_KV_PREFIX } from "./debrid/budget.ts";
import { CHECK_ESTIMATE_PREFIX, type CheckTimeEntry } from "./check-estimate.ts";
import { TORBOX_AVAILABILITY_PREFIX } from "./debrid/torbox.ts";
import { sha256Hex } from "./lib/crypto.ts";
import { META_CACHE_VERSION, type MetaCacheEntry } from "./meta/provider.ts";
import { POOL_CACHE_VERSION, type PoolCacheEntry } from "./pool-cache.ts";
import { SOURCE_CACHE_PREFIX, type SourceCacheEntry } from "./sources/pool.ts";

/** T with every field present and non-null, all the way down */
type Full<T> = T extends readonly (infer U)[]
  ? Full<U>[]
  : T extends object
    ? { [K in keyof T]-?: Full<Exclude<T[K], null | undefined>> }
    : T;

/** keys and value types of what KV holds (JSON), arrays as the union of their items */
function shapeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return `[${[...new Set(v.map(shapeOf))].sort().join("|")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${k}:${shapeOf(o[k])}`)
      .join(",")}}`;
  }
  return typeof v;
}

async function fingerprint(...stored: unknown[]): Promise<string> {
  const shapes = stored.map((v) => shapeOf(JSON.parse(JSON.stringify(v))));
  return (await sha256Hex(shapes.join("\n"))).slice(0, 16);
}

/** checks the fingerprint recorded for `version` (and that it is the newest one) */
async function expectRecorded(
  history: Record<string, string>,
  version: string,
  actual: string,
): Promise<void> {
  const versions = Object.keys(history);
  expect(versions.at(-1), "the current version is the last line").toBe(version);
  expect(new Set(Object.values(history)).size, "every version has its own shape").toBe(
    versions.length,
  );
  expect(
    actual,
    `the cached shape of version ${version} changed: bump the version and add a line`,
  ).toBe(history[version]);
}

const META: Full<MediaMeta> = {
  type: "series",
  imdbId: "tt0903747",
  tmdbId: 1396,
  tvdbId: 81189,
  title: "Breaking Bad",
  aliases: ["BB"],
  year: 2008,
  seasonEpisodeCounts: { 1: 7 },
  absoluteEpisode: 2,
  airDate: "2008-01-27",
  anilistId: 1,
  malId: 2,
  kitsuId: 3,
  anidbId: 4,
  localTitles: { "ru-RU": "Во все тяжкие" },
  originalLanguage: "en",
  animation: true,
  adult: true,
  runtimeMinutes: 47,
  releaseDates: { theatrical: "2008-01-20", digital: "2008-02-01", primary: "2008-01-20" },
  nextEpisode: { season: 6, episode: 1, airDate: "2026-12-11" },
  episodeAirDate: "2008-01-27",
  lastAirDate: "2013-09-29",
};

const RESULT: Full<SourceResult> = {
  infoHash: "a".repeat(40),
  title: "Breaking.Bad.S01E02.1080p.WEB-DL",
  sizeBytes: 1,
  sizeTolerance: 1,
  seeders: 1,
  origin: "idx",
  magnet: "magnet:?xt=urn:btih:a",
  downloadUrl: "https://indexer.example.com/dl/1",
  cached: true,
  origins: ["Indexer"],
  fileIdx: 1,
};

const PARSED: Full<ParsedRelease> = {
  title: "Breaking Bad",
  year: 2008,
  resolution: "1080p",
  source: "webdl",
  codec: "avc",
  visual: ["hdr"],
  audio: ["ddp"],
  channels: "5.1",
  languages: ["en"],
  subtitles: ["en"],
  dubbed: true,
  seasons: [1],
  episodes: [2],
  isPack: false,
  isComplete: false,
  group: "GRP",
  isExtra: false,
  airDate: "2008-01-27",
};

const CANDIDATE: Full<Candidate> = {
  infoHash: "a".repeat(40),
  result: RESULT,
  parsed: PARSED,
  cached: true,
  inLibrary: true,
  file: { id: "1", name: "a.mkv", sizeBytes: 1, videoHash: "8e245d9679d31e12" },
};

describe("cache shapes", () => {
  it("stream pools (streams:v<POOL_CACHE_VERSION>:)", async () => {
    const entry: Full<PoolCacheEntry> = {
      at: 1,
      pinned: "a".repeat(40),
      out: {
        meta: META,
        candidates: [CANDIDATE],
        groups: [0],
        tiers: [3],
        totalFound: 1,
        warnings: ["w"],
        matched: 1,
        debridIssue: "auth",
        sourceRuns: [{ id: "s", label: "l", count: 1, ms: 1, error: "e", code: "auth" }],
        hints: { preferGroups: { best: ["GRP"], alternatives: ["ALT"] } },
      },
    };
    const history: Record<string, string> = {
      "6": "f70c812587d2705d",
      "7": "286ec9f89aa104d1",
      "8": "7984f53792fb7795",
    };
    await expectRecorded(history, String(POOL_CACHE_VERSION), await fingerprint(entry));
  });

  it("metadata (meta:<META_CACHE_VERSION>:)", async () => {
    const hit: Full<Extract<MetaCacheEntry, { hit: unknown }>> = {
      hit: {
        meta: META,
        absoluteByEpisode: { "1:2": 2 },
        episodeAirDates: { "1:2": "2008-01-27" },
        sources: ["tmdb"],
      },
    };
    const miss: Full<Extract<MetaCacheEntry, { miss: true }>> = { miss: true };
    const history: Record<string, string> = {
      v6: "5375850dcc66057c",
      v7: "641d529b4b80d994",
    };
    await expectRecorded(history, META_CACHE_VERSION, await fingerprint(hit, miss));
  });

  it("resolved links (dl:v<n>:)", async () => {
    const link: Full<CachedLink> = { url: "https://cdn.example.com/f", filename: "f.mkv" };
    const history: Record<string, string> = {
      "dl:v2:": "2a37b6d515cce62c",
    };
    await expectRecorded(history, LINK_CACHE_PREFIX, await fingerprint(link));
  });

  it("TorBox availability (tb:avail:v<n>:)", async () => {
    const answer: Record<string, Full<Availability>> = {
      ["a".repeat(40)]: {
        cached: true,
        files: [{ id: "1", name: "a.mkv", sizeBytes: 1, videoHash: "8e245d9679d31e12" }],
      },
    };
    const history: Record<string, string> = {
      "tb:avail:v1:": "2662a5363549f9c1",
      "tb:avail:v2:": "6095657094c2f746",
    };
    await expectRecorded(history, TORBOX_AVAILABILITY_PREFIX, await fingerprint(answer, 4));
  });

  it("source cache entries (src:): the envelope around each source's own data", async () => {
    // each source versions its own data in its key (e.g. "eztv:v3:"); this is the wrapper
    const entry: Full<SourceCacheEntry<string>> = { storedAt: 1, value: "x" };
    const history: Record<string, string> = {
      "src:": "028fb080ce993d8b",
    };
    await expectRecorded(history, SOURCE_CACHE_PREFIX, await fingerprint(entry));
  });
});

const SIZE: Full<DisplaySize> = { bytes: 1, tolerance: 1 };
const SCORES = Object.fromEntries(RATING_SOURCES.map((s) => [s, 1])) as Full<Scores>;
const ART: Full<ArtImage> = { url: "https://img.example.com/a.png", lang: "en", rank: 1 };
const CAP: Full<SearchCap> = { available: true, params: ["q"] };
/**
 * Real-Debrid file lists (rdfiles:): Real-Debrid lists no OpenSubtitles hash, so these
 * entries never carry DebridFile.videoHash (TorBox's, in tb:avail:, does).
 */
const FILE: Full<Omit<DebridFile, "videoHash">> = { id: "1", name: "a.mkv", sizeBytes: 1 };

/**
 * Each source (and the library catalog, and the anime id tables) versions its own data in its
 * key prefix, inside the `src:` envelope: [prefix, the values stored under it, fingerprints].
 * A new cache under `src:` gets a line here.
 */
const PREVIEW: Full<MetaPreview> = {
  id: "tt0903747",
  type: "series",
  name: "Breaking Bad",
  poster: "p",
  posterShape: "poster",
  background: "b",
  landscapePoster: "l",
  logo: "o",
  description: "d",
  releaseInfo: "2008",
  imdbRating: "9.5",
  genres: ["Drama"],
};
const PERSON = { name: "n", character: "c", photo: "p", tmdbId: 1 };
const BROWSE_META: Full<MetaDetail> = {
  ...PREVIEW,
  released: "2008-01-20",
  runtime: "47 min",
  country: "US",
  language: "en",
  website: "w",
  awards: "a",
  status: "Ended",
  director: ["d"],
  writer: ["w"],
  cast: ["c"],
  ageRating: "TV-MA",
  links: [{ name: "n", category: "Genres", url: "u" }],
  trailers: [{ source: "s", type: "Trailer", name: "n" }],
  trailerStreams: [{ ytId: "y", title: "t" }],
  videos: [
    {
      id: "tt0903747:1:2",
      title: "t",
      season: 1,
      episode: 2,
      released: "2008-01-27",
      overview: "o",
      thumbnail: "t",
      available: true,
      runtime: "47 min",
      rating: "8",
      seasonPoster: "s",
    },
  ],
  behaviorHints: { defaultVideoId: "tt0903747:1:1", hasScheduledVideos: true },
  app_extras: {
    cast: [PERSON],
    directors: [PERSON],
    writers: [PERSON],
    certification: "TV-MA",
    certificationLocal: "16",
    certifications: { US: "TV-MA", DE: "16" },
    seasonPosters: ["s"],
    ratings: { imdb: "9.5" },
  },
};

const KITSU_IMAGE = { tiny: "t", small: "s", medium: "m", large: "l", original: "o" };
const KITSU_ANIME: Full<KitsuAnime> = {
  id: "1",
  genres: ["g"],
  malId: 1,
  attributes: {
    canonicalTitle: "c",
    titles: { en: "e" },
    abbreviatedTitles: ["a"],
    ageRating: "PG",
    ageRatingGuide: "g",
    nextRelease: "2010-07-04T00:00:00.000Z",
    synopsis: "s",
    subtype: "TV",
    status: "finished",
    startDate: "2009-04-05",
    endDate: "2010-07-04",
    episodeCount: 1,
    episodeLength: 1,
    posterImage: KITSU_IMAGE,
    coverImage: KITSU_IMAGE,
    youtubeVideoId: "y",
  },
};
const KITSU_EPISODE: Full<KitsuEpisode> = {
  number: 1,
  title: "t",
  overview: "o",
  airdate: "2009-04-05",
  thumbnail: "t",
  length: 1,
};

const SOURCE_DATA: [string, unknown[], Record<string, string>][] = [
  [
    ANIMETOSHO_CACHE_PREFIX,
    [{ results: [RESULT], full: true } satisfies Full<AnimetoshoPage>],
    { "animetosho:v1:": "f0173b467e587cd2" },
  ],
  [
    EZTV_CACHE_PREFIX,
    [
      {
        results: [{ ...RESULT, season: 1, episode: 2 }],
        pages: 1,
        done: true,
        total: 1,
      } satisfies Full<EztvList>,
    ],
    { "eztv:v3:": "ce79a5bafd99860c" },
  ],
  [
    KNABEN_CACHE_PREFIX,
    [{ results: [RESULT], truncated: true } satisfies Full<KnabenPage>],
    { "knaben:v1:": "ee3ebab4737c2281" },
  ],
  [
    NEKOBT_CACHE_PREFIX,
    [
      {
        results: [RESULT],
        more: true,
        media: { id: "m", tvdbId: 1, imdbId: "tt1" },
      } satisfies Full<NekoPage>,
    ],
    { "nekobt:v1:": "b6536ab4d8d80de9" },
  ],
  [
    RUTOR_CACHE_PREFIX,
    [[{ title: "t", infoHash: "a".repeat(40), size: SIZE, seeders: 1 }] satisfies Full<RutorRow>[]],
    { "rutor:v1:": "f875c0263fcf8b8a" },
  ],
  [
    SEADEX_CACHE_PREFIX,
    [
      [
        {
          releaseGroup: "GRP",
          tracker: "Nyaa",
          infoHash: "a".repeat(40),
          isBest: true,
          dualAudio: true,
          files: [{ name: "a.mkv", length: 1 }],
        },
      ] satisfies Full<SeadexTorrent>[],
    ],
    { "seadex:v1:": "f277871f00474e05" },
  ],
  [TOKYOTOSHO_CACHE_PREFIX, [[RESULT]], { "tokyotosho:v1:": "8b51fc755afdf9b6" }],
  [
    TORRENT_DB_CACHE_PREFIX,
    [[{ result: RESULT, episodes: { "1:2": 0 } }] satisfies Full<TorrentDbEntry>[]],
    { "torrent-db:v1:": "e6dfa49715e2c08c" },
  ],
  [TORRENTS_CSV_CACHE_PREFIX, [[RESULT]], { "tcsv:v1:": "8b51fc755afdf9b6" }],
  [YTS_CACHE_PREFIX, [[RESULT]], { "yts:v1:": "8b51fc755afdf9b6" }],
  // the addon's own streams, passed through as they came
  [STREMIO_ADDON_CACHE_PREFIX, [{ streams: [] }], { "addon:": "146901c4d576f767" }],
  [
    COOLDOWN_CACHE_PREFIX,
    [{ status: 429, until: 1 } satisfies Full<CooldownMarker>],
    { "cooldown:v1:": "6b4c0e4abb9e45c0" },
  ],
  [
    STALL_CACHE_PREFIX,
    [{ "source-id": 1 } satisfies StallMarkers],
    { "stall:v1:": "8d6c4e5e17798d40" },
  ],
  [
    HINTS_CACHE_PREFIX,
    [
      {
        hints: { preferGroups: { best: ["GRP"], alternatives: ["ALT"] } },
      } satisfies Full<{ hints: RankHints }>,
      { hints: null },
    ],
    { "hints:": "75d1c124b7b2a2a3" },
  ],
  [
    TORZNAB_CAPS_CACHE_PREFIX,
    [{ search: CAP, tvSearch: CAP, movieSearch: CAP } satisfies Full<TorznabCaps>],
    { "torznab-caps:": "d74922fc3996a1b2" },
  ],
  [
    LIBRARY_CACHE_PREFIX,
    [
      [
        {
          hash: "a".repeat(40),
          name: "n",
          size: 1,
          added: "2026-12-01T00:00:00.000Z",
          id: "1",
          videos: 2,
          largestVideo: "a.mkv",
          episodic: true,
        },
      ] satisfies Full<LibraryItem>[],
    ],
    // entries live LIBRARY_CACHE_S (2 min) and read the optional counts with defaults
    { "library:": "d258a7256276a0c9" },
  ],
  [
    MAPPING_CACHE_PREFIX,
    [
      {
        ["a".repeat(40)]: {
          imdbId: "tt1",
          name: "n",
          poster: "p",
          year: 2008,
          at: 1,
          failed: true,
        },
      } satisfies Record<string, Full<Mapping>>,
    ],
    // v2 marked failed lookups; v3 (same shape) drops v2 misses of names parsed with the year
    // left in the title (Workers clock at module load), so this line moved rather than grew
    { "libmap:v3:": "99dd98f567070fcc" },
  ],
  [RD_FILES_CACHE_PREFIX, [[FILE]], { "rdfiles:v1:": "d509b69e25dff56b" }],
  // browse: built metas in KV, catalog pages in the Cache API
  [
    META_KV_PREFIX,
    [{ meta: BROWSE_META, ttlSeconds: 1 } satisfies Full<BrowseCachedMeta>],
    { "browse:meta:v1:": "debe7ec17dd62578", "browse:meta:v2:": "48366d4a3c08ec81" },
  ],
  [
    BROWSE_CATALOG_EDGE_NS,
    [{ metas: [PREVIEW], ttlSeconds: 1 } satisfies Full<BrowseCachedPage>],
    // v2 (same shape) drops the pages v1 kept from before the keys carried the deployed
    // version, so this line moved rather than grew
    { "browse-catalog-v2": "7fed3841c02633a9" },
  ],
  // browse enrichers: id-keyed lookups ({ v: null } = the service had none)
  [
    CINEMETA_CACHE_PREFIX,
    [
      { v: { imdbRating: "9.5", tvdb: 1, tmdb: 1 } } satisfies StoredLookup<Full<CinemetaFacts>>,
      { v: null },
    ],
    { "browse:cinemeta:v1:": "5904efbd1a1eb9c8" },
  ],
  [
    MDBLIST_CACHE_PREFIX,
    [
      {
        v: { scores: SCORES, tvdb: 1, tmdb: 1 },
      } satisfies StoredLookup<Full<MdblistRatings>>,
      { v: null },
    ],
    { "browse:mdblist:v1:": "cbdfd9360459761b" },
  ],
  [PAUSE_KEY, [{ until: 1 }], { "browse:mdblist:pause": "2f737c338d7b513f" }],
  // state kept across deploys (lib/deploy-cache.ts): TorBox uncached adds in the last hour
  [BUDGET_KV_PREFIX, [[1]], { "budget:v1:": "ecbc77bc88d616cd" }],
  // the cache check's average request time per provider (check-estimate.ts)
  [
    CHECK_ESTIMATE_PREFIX,
    [{ avgMs: 1, at: 1 } satisfies Full<CheckTimeEntry>],
    { "check-ms:v1:": "78ada15f04312070" },
  ],
  [
    FANART_CACHE_PREFIX,
    [
      {
        v: { logo: [ART], background: [ART], poster: [ART], clearArt: [ART] },
      } satisfies StoredLookup<Full<FanartArt>>,
      { v: null },
    ],
    { "browse:fanart:v1:": "3d6ede95d2d9568e" },
  ],
  [
    TMDB_ART_CACHE_PREFIX,
    [{ v: { logo: [ART], background: [ART] } } satisfies StoredLookup<Full<TmdbArt>>, { v: null }],
    { "browse:tmdbart:v1:": "10cf5b90758010d8" },
  ],
  // browse list slots and Airing Tonight, in the Cache API (hours to a month)
  [
    MDBLIST_EDGE_NS,
    [
      [
        {
          id: 1,
          title: "t",
          imdb_id: "tt1",
          tvdb_id: 1,
          mediatype: "movie",
          release_year: 2008,
          poster: "p",
          adult: 0,
          genres: ["drama"],
        },
      ] satisfies Full<MdblistItem>[],
    ],
    // v2: items carry genres (append_to_response=genres) for the IMDb Top genre filter
    { "browse-mdblist-v1": "02a1d358a8181480", "browse-mdblist-v2": "2908ef3192ca2549" },
  ],
  [
    TMDB_LISTS_EDGE_NS,
    [
      [
        {
          id: 1,
          media_type: "movie",
          title: "t",
          name: "n",
          original_title: "o",
          original_name: "o",
          overview: "o",
          poster_path: "/p.jpg",
          backdrop_path: "/b.jpg",
          release_date: "2008-01-20",
          first_air_date: "2008-01-20",
          adult: false,
        },
      ] satisfies Full<TmdbItem>[],
    ],
    { "browse-tmdb-lists-v1": "2d1fc16bf4490d6b" },
  ],
  [
    IMDB_ID_EDGE_NS,
    [{ imdb: "tt1" }, { imdb: null }],
    { "browse-tmdb-imdb-v1": "ac177d573bc23aad" },
  ],
  [TVMAZE_EDGE_NS, [[PREVIEW]], { "browse-tvmaze-v1": "d8671f89e5c0e1b2" }],
  // browse anime: catalog pages and AniList / Kitsu answers in KV, kept for weeks (stale-on-error)
  [
    ANIME_KV_PREFIX,
    [
      { at: 1, fresh: 1, v: { metas: [PREVIEW], partial: false } } satisfies Full<
        StoredEntry<AnimePage>
      >,
      { at: 1, fresh: 1, v: null },
      { at: 1, fresh: 1, v: 1 } satisfies Full<StoredEntry<number>>,
      { at: 1, fresh: 1, v: KITSU_ANIME } satisfies Full<StoredEntry<KitsuAnime>>,
      { at: 1, fresh: 1, v: [KITSU_EPISODE] } satisfies Full<StoredEntry<KitsuEpisode[]>>,
      { at: 1, fresh: 1, v: [{ name: "n", character: "c", photo: "p" }] } satisfies Full<
        StoredEntry<AnimeCredit[]>
      >,
      {
        at: 1,
        fresh: 1,
        v: { title: "t", genres: ["g"], status: "s", episodes: 1, rating: "r" },
      } satisfies Full<StoredEntry<MalDetails>>,
      { until: 1 } satisfies Full<DownMarker>,
    ],
    // v2: entries carry their own freshness, pages a "partial" flag; hosts marked down
    // v3: Kitsu entries carry genres; MyAnimeList characters (Jikan)
    // v4: no AniList answers; Kitsu entries carry age rating, next release, MyAnimeList id;
    // MyAnimeList aired counts
    // v5: no Jikan answers; Kitsu characters, MyAnimeList details, TMDB aired counts
    {
      "browse:anime:v1:": "32bb0d3d0e6778b2",
      "browse:anime:v2:": "56835f188076ab71",
      "browse:anime:v3:": "2f244332dd204220",
      "browse:anime:v4:": "c4a3af1a731e8bbe",
      "browse:anime:v5:": "69e36c057d6bc7f9",
    },
  ],
  [
    ANIME_IDS_PREFIX,
    [
      {
        "1": [
          {
            anidb: 1,
            tvdb: 1,
            season: 1,
            offset: 0,
            imdb: "tt1",
            tmdbMovie: 1,
            tmdbShow: 1,
            mal: [1],
            anilist: [1],
          },
        ],
      } satisfies Record<string, Full<AnimeEntry>[]>,
      { at: 1 } satisfies Full<BuiltMarker>,
      { anidb: 1, mal: 1, anilist: 1, tvdb: 1 } satisfies Full<KitsuMapping>,
      { miss: true },
    ],
    { "anime:ids:v1:": "cf4d9c585c2c93ae" },
  ],
];

describe("cache shapes: each source's own data", () => {
  it("every prefix is listed once", () => {
    const prefixes = SOURCE_DATA.map(([p]) => p);
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  for (const [prefix, stored, history] of SOURCE_DATA) {
    it(`${prefix} (bump the prefix's version when its data changes)`, async () => {
      await expectRecorded(history, prefix, await fingerprint(...stored));
    });
  }
});
