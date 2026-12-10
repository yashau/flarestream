/**
 * Anime id mapping: Kitsu → AniDB / MyAnimeList / AniList → TVDB series + season (+ episode
 * offset) / IMDb / TMDB.
 *
 * Data:
 * - Kitsu's public API, GET {kitsu}/anime/<id>/mappings: the entry's AniDB, MyAnimeList,
 *   AniList and TVDB ids. Cached per id in KV.
 * - Kometa Anime-IDs (https://github.com/Kometa-Team/Anime-IDs, MIT licence), one JSON file
 *   keyed by AniDB id: {tvdb_id, tvdb_season (-1 = absolute numbering, 0 = specials),
 *   tvdb_epoffset, imdb_id, mal_id, anilist_id, tmdb_movie_id, tmdb_show_id}; mal_id /
 *   anilist_id / imdb_id may be comma-separated lists. Fetched at runtime (~2 MB) and stored
 *   in KV as ANIME_ID_BUCKETS small buckets, so a lookup reads one bucket, not the file.
 *   Rebuilt in the background after ANIME_IDS_REFRESH_S.
 */
import { fetchJson, HttpError, MAX_OUTBOUND_CONNECTIONS, settledWithLimit } from "../lib/http.ts";

export const ANIME_IDS_URL =
  "https://raw.githubusercontent.com/Kometa-Team/Anime-IDs/master/anime_ids.json";
export const KITSU_API = "https://kitsu.io/api/edge";
export const ANIME_ID_BUCKETS = 32;
/** rebuild the index (in the background) once it is this old */
export const ANIME_IDS_REFRESH_S = 7 * 86_400;
/** buckets outlive the refresh interval so lookups never find them gone */
export const ANIME_IDS_TTL_S = 30 * 86_400;
export const KITSU_MAPPING_TTL_S = 30 * 86_400;
export const KITSU_MISS_TTL_S = 86_400;
export const ANIME_IDS_PREFIX = "anime:ids:v1:";
const BUILT_KEY = "built";
/** marks a warm-up build in flight, so another isolate's warm-up leaves it alone */
const LOCK_KEY = "building";
/** how long a warm-up build holds the lock (KV's shortest TTL; a build takes seconds) */
export const ANIME_IDS_LOCK_S = 60;
const MEMO_MS = 10 * 60_000;

/** One AniDB entry of the dataset, compacted. */
export interface AnimeEntry {
  anidb: number;
  tvdb: number | null;
  /** TVDB season; -1 = the show is numbered absolutely on TVDB; 0 = specials */
  season: number | null;
  /** add to the entry's episode number to get the TVDB episode (or absolute) number */
  offset: number;
  imdb: string | null;
  tmdbMovie: number | null;
  tmdbShow: number | null;
  mal: number[];
  anilist: number[];
}

/** Everything known about one Kitsu entry. */
export interface AnimeIds {
  kitsuId: number | null;
  anidbId: number | null;
  malId: number | null;
  anilistId: number | null;
  tvdbId: number | null;
  tvdbSeason: number | null;
  episodeOffset: number;
  imdbId: string | null;
  tmdbMovieId: number | null;
  tmdbShowId: number | null;
}

export interface LookupOptions {
  /** schedules a stale-index rebuild after the response (waitUntil); without it, inline */
  background?: (work: () => Promise<unknown>) => void;
  /** never download the dataset: a missing index reads as empty (for cheap, optional lookups) */
  readOnly?: boolean;
}

/** a JSON key/value store (KV, or a source's ctx.cache) */
export interface AnimeIdStore {
  get<T>(key: string): Promise<T | null>;
  put<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
}

export interface AnimeIdResolver {
  byKitsu(kitsuId: number, opts?: LookupOptions): Promise<AnimeIds | null>;
  /** dataset entries for a TVDB series (all its seasons) */
  byTvdb(tvdbId: number, opts?: LookupOptions): Promise<AnimeEntry[]>;
}

/**
 * What a warm-up did: "fresh" the index was there and young; "built" it was (re)built now;
 * "busy" another isolate's warm-up holds the build lock.
 */
export type AnimeIdWarm = "fresh" | "built" | "busy";

/** The resolver plus lookups by MyAnimeList and AniList id (index only, no Kitsu call). */
export interface AnimeIdIndex extends AnimeIdResolver {
  /**
   * Builds the index unless it is there and fresh (one KV read then). Safe to call any number
   * of times: one build per isolate at a time, and a build another isolate's warm-up holds the
   * lock for is left to it.
   */
  warm(): Promise<AnimeIdWarm>;
  /** ids of the entry with this MyAnimeList id (kitsuId null: the index has no Kitsu ids) */
  byMal(malId: number, opts?: LookupOptions): Promise<AnimeIds | null>;
  /** ids of the entry with this AniList id (kitsuId null) */
  byAnilist(anilistId: number, opts?: LookupOptions): Promise<AnimeIds | null>;
}

/** AnimeIds of a dataset entry found by its MyAnimeList / AniList id. */
export function idsOfEntry(e: AnimeEntry, known: { malId?: number; anilistId?: number }): AnimeIds {
  return {
    kitsuId: null,
    anidbId: e.anidb,
    malId: known.malId ?? e.mal[0] ?? null,
    anilistId: known.anilistId ?? e.anilist[0] ?? null,
    tvdbId: e.tvdb,
    tvdbSeason: e.season,
    episodeOffset: e.offset,
    imdbId: e.imdb,
    tmdbMovieId: e.tmdbMovie,
    tmdbShowId: e.tmdbShow,
  };
}

export interface AnimeIdDeps {
  /** where the index and Kitsu answers live (keys get the ANIME_IDS_PREFIX prefix) */
  store?: AnimeIdStore;
  fetch?: typeof fetch;
  now?: () => number;
  datasetUrl?: string;
  kitsuApi?: string;
}

const text = (v: unknown): string =>
  typeof v === "string" || typeof v === "number" ? String(v) : "";
const ids = (v: unknown): number[] =>
  text(v)
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
const one = (v: unknown): number | null => ids(v)[0] ?? null;

/** Dataset JSON → compact entries (invalid rows skipped). */
export function parseAnimeIds(data: unknown): AnimeEntry[] {
  if (!data || typeof data !== "object") return [];
  const out: AnimeEntry[] = [];
  for (const [key, raw] of Object.entries(data as Record<string, Record<string, unknown>>)) {
    const anidb = Number(key);
    if (!Number.isInteger(anidb) || anidb <= 0 || !raw || typeof raw !== "object") continue;
    const season = Number(raw.tvdb_season);
    const imdb = text(raw.imdb_id)
      .split(",")
      .map((s) => s.trim())
      .find((s) => /^tt\d{1,10}$/.test(s));
    out.push({
      anidb,
      tvdb: one(raw.tvdb_id),
      season: raw.tvdb_season != null && Number.isInteger(season) ? season : null,
      offset: Number.isInteger(Number(raw.tvdb_epoffset)) ? Number(raw.tvdb_epoffset) : 0,
      imdb: imdb ?? null,
      tmdbMovie: one(raw.tmdb_movie_id),
      tmdbShow: one(raw.tmdb_show_id),
      mal: ids(raw.mal_id),
      anilist: ids(raw.anilist_id),
    });
  }
  return out;
}

/**
 * AniList id of a TVDB season among a series' dataset entries: the entry of that season whose
 * episode offset covers `episode` (split cours), else an absolutely numbered entry (season -1).
 */
export function anilistForSeason(
  entries: AnimeEntry[],
  season: number,
  episode: number | null,
): number | null {
  return entryForSeason(entries, season, episode, (e) => e.anilist.length > 0)?.anilist[0] ?? null;
}

/**
 * The dataset entry (one AniDB anime) of a TVDB season among a series' entries: the entry of
 * that season whose episode offset covers `episode` (split cours), else an absolutely
 * numbered entry (season -1). `usable` limits the choice (e.g. entries with an AniList id).
 */
export function entryForSeason(
  entries: AnimeEntry[],
  season: number,
  episode: number | null,
  usable: (e: AnimeEntry) => boolean = () => true,
): AnimeEntry | null {
  const inSeason = entries
    .filter((e) => e.season === season && usable(e))
    .sort((a, b) => b.offset - a.offset);
  return (
    inSeason.find((e) => episode === null || e.offset < episode) ??
    inSeason.at(-1) ??
    entries.find((e) => e.season === -1 && usable(e)) ??
    null
  );
}

/** FNV-1a, so the bucket of a key is stable across isolates and deploys. */
export function bucketOf(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % ANIME_ID_BUCKETS;
}

/** Index keys of an entry: a<anidb>, m<mal>, l<anilist>, t<tvdb>. */
function keysOf(e: AnimeEntry): string[] {
  return [
    `a${e.anidb}`,
    ...e.mal.map((m) => `m${m}`),
    ...e.anilist.map((l) => `l${l}`),
    ...(e.tvdb ? [`t${e.tvdb}`] : []),
  ];
}

export function buildBuckets(entries: AnimeEntry[]): Record<string, AnimeEntry[]>[] {
  const buckets: Record<string, AnimeEntry[]>[] = Array.from(
    { length: ANIME_ID_BUCKETS },
    () => ({}),
  );
  for (const e of entries) {
    for (const key of keysOf(e)) {
      const b = buckets[bucketOf(key)] as Record<string, AnimeEntry[]>;
      (b[key] ??= []).push(e);
    }
  }
  return buckets;
}

export interface KitsuMapping {
  anidb: number | null;
  mal: number | null;
  anilist: number | null;
  tvdb: number | null;
}

export function parseKitsuMappings(data: unknown): KitsuMapping {
  const out: KitsuMapping = { anidb: null, mal: null, anilist: null, tvdb: null };
  const rows = (
    data as { data?: { attributes?: { externalSite?: string; externalId?: string } }[] }
  )?.data;
  for (const row of Array.isArray(rows) ? rows : []) {
    const site = row?.attributes?.externalSite ?? "";
    const id = one(row?.attributes?.externalId);
    if (id === null) continue;
    if (site === "anidb") out.anidb ??= id;
    else if (site === "myanimelist/anime") out.mal ??= id;
    else if (site === "anilist/anime") out.anilist ??= id;
    else if (site === "thetvdb" || site === "thetvdb/series") out.tvdb ??= id;
  }
  return out;
}

export type BuiltMarker = { at: number };

export function createAnimeIdResolver(deps: AnimeIdDeps = {}): AnimeIdIndex {
  const store = deps.store;
  const kv: AnimeIdStore = {
    get: async <T>(key: string) => (store ? store.get<T>(ANIME_IDS_PREFIX + key) : null),
    put: async (key, value, ttl) => {
      if (store) await store.put(ANIME_IDS_PREFIX + key, value, ttl);
    },
  };
  const now = deps.now ?? Date.now;
  const doFetch = deps.fetch ?? fetch;
  const memo = new Map<number, { at: number; bucket: Record<string, AnimeEntry[]> }>();
  let building: Promise<void> | null = null;

  async function rebuild(): Promise<void> {
    const data = await fetchJson<unknown>(deps.datasetUrl ?? ANIME_IDS_URL, {
      fetch: doFetch,
      timeoutMs: 20_000,
      retries: 1,
      label: "anime id dataset",
    });
    const buckets = buildBuckets(parseAnimeIds(data));
    await settledWithLimit(
      buckets.map((b, i) => [i, b] as const),
      MAX_OUTBOUND_CONNECTIONS,
      ([i, b]) => kv.put(`b${i}`, b, ANIME_IDS_TTL_S),
    );
    await kv.put<BuiltMarker>(BUILT_KEY, { at: now() }, ANIME_IDS_TTL_S);
    memo.clear();
  }

  function rebuildOnce(): Promise<void> {
    building ??= rebuild().finally(() => {
      building = null;
    });
    return building;
  }

  /** concurrent warm-ups in this isolate share one */
  let warming: Promise<AnimeIdWarm> | null = null;

  async function warmOnce(): Promise<AnimeIdWarm> {
    const built = await kv.get<BuiltMarker>(BUILT_KEY);
    if (built && now() - built.at <= ANIME_IDS_REFRESH_S * 1000) return "fresh";
    if (!building) {
      const lock = await kv.get<BuiltMarker>(LOCK_KEY);
      if (lock && now() - lock.at < ANIME_IDS_LOCK_S * 1000) return "busy";
      await kv.put<BuiltMarker>(LOCK_KEY, { at: now() }, ANIME_IDS_LOCK_S);
    }
    await rebuildOnce();
    return "built";
  }

  /** false: there is no index (read-only lookups don't build one) */
  async function ensureIndex(opts?: LookupOptions): Promise<boolean> {
    const built = await kv.get<BuiltMarker>(BUILT_KEY);
    if (opts?.readOnly) return built !== null;
    if (!built) {
      await rebuildOnce();
      return true;
    }
    if (now() - built.at > ANIME_IDS_REFRESH_S * 1000) {
      if (opts?.background) opts.background(() => rebuildOnce().catch(() => undefined));
      else await rebuildOnce();
    }
    return true;
  }

  async function lookup(key: string, opts?: LookupOptions): Promise<AnimeEntry[]> {
    const n = bucketOf(key);
    const hit = memo.get(n);
    if (hit && now() - hit.at < MEMO_MS) return hit.bucket[key] ?? [];
    if (!(await ensureIndex(opts))) return [];
    const bucket = (await kv.get<Record<string, AnimeEntry[]>>(`b${n}`)) ?? {};
    memo.set(n, { at: now(), bucket });
    return bucket[key] ?? [];
  }

  async function kitsuMapping(kitsuId: number): Promise<KitsuMapping | null> {
    const key = `kitsu:${kitsuId}`;
    const cached = await kv.get<KitsuMapping | { miss: true }>(key);
    if (cached) return "miss" in cached ? null : cached;
    let data: unknown;
    try {
      data = await fetchJson<unknown>(
        `${deps.kitsuApi ?? KITSU_API}/anime/${kitsuId}/mappings?page%5Blimit%5D=20`,
        {
          fetch: doFetch,
          timeoutMs: 5000,
          retries: 1,
          label: "Kitsu",
          headers: { accept: "application/vnd.api+json" },
        },
      );
    } catch (err) {
      const notFound = err instanceof HttpError && err.status === 404;
      if (notFound) await kv.put(key, { miss: true }, KITSU_MISS_TTL_S);
      throw err;
    }
    const m = parseKitsuMappings(data);
    await kv.put(key, m, KITSU_MAPPING_TTL_S);
    return m;
  }

  return {
    warm() {
      warming ??= warmOnce().finally(() => {
        warming = null;
      });
      return warming;
    },
    async byKitsu(kitsuId, opts) {
      const m = await kitsuMapping(kitsuId);
      if (!m) return null;
      const keys = [
        m.anidb ? `a${m.anidb}` : null,
        m.mal ? `m${m.mal}` : null,
        m.anilist ? `l${m.anilist}` : null,
      ].filter((k): k is string => k !== null);
      let entry: AnimeEntry | null = null;
      for (const key of keys) {
        entry = (await lookup(key, opts))[0] ?? null;
        if (entry) break;
      }
      return {
        kitsuId,
        anidbId: entry?.anidb ?? m.anidb,
        malId: m.mal ?? entry?.mal[0] ?? null,
        anilistId: m.anilist ?? entry?.anilist[0] ?? null,
        tvdbId: entry?.tvdb ?? m.tvdb,
        tvdbSeason: entry?.season ?? null,
        episodeOffset: entry?.offset ?? 0,
        imdbId: entry?.imdb ?? null,
        tmdbMovieId: entry?.tmdbMovie ?? null,
        tmdbShowId: entry?.tmdbShow ?? null,
      };
    },
    byTvdb: (tvdbId, opts) => lookup(`t${tvdbId}`, opts),
    async byMal(malId, opts) {
      const e = (await lookup(`m${malId}`, opts))[0];
      return e ? idsOfEntry(e, { malId }) : null;
    },
    async byAnilist(anilistId, opts) {
      const e = (await lookup(`l${anilistId}`, opts))[0];
      return e ? idsOfEntry(e, { anilistId }) : null;
    },
  };
}
