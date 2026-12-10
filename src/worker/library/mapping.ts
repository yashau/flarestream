/**
 * Library group → IMDb id (so the item opens the normal meta page and the addon's normal
 * streams). TMDB title search first; anime names TMDB can't place go through Kitsu and the
 * anime id mapping. Results are remembered per torrent hash in one KV entry per account
 * and type (one read and at most one write per catalog page), for MAPPING_STORE_TTL_S;
 * misses are retried after MAPPING_RETRY_S. Lookups per page are bounded by a subrequest
 * budget (MAP_SUBREQUESTS_PER_PAGE); what doesn't fit waits for a later page view.
 */
import type { AnimeIdResolver } from "../anime/ids.ts";
import type { MediaType, SourceCache } from "../core/types.ts";
import type { TitleMatch, TmdbSearch } from "../meta/tmdb-search.ts";
import { findAnime, looksLikeAnime } from "./anime-match.ts";
import type { LibraryGroup } from "./groups.ts";

/** the mapping entry lives this long after its last write */
export const MAPPING_STORE_TTL_S = 30 * 86_400;
/** a title that couldn't be mapped is looked up again after this long */
export const MAPPING_RETRY_S = 7 * 86_400;
/** most outbound requests one catalog page spends on lookups (Workers free plan: 50 in all) */
export const MAP_SUBREQUESTS_PER_PAGE = 40;
/** worst case of one lookup: TMDB search ×2 + external ids, Kitsu search + mappings */
export const MAX_FETCHES_PER_LOOKUP = 5;
/** lookups in flight at once (Workers allow 6 open connections) */
export const MAP_CONCURRENCY = 4;
/** key prefix of the mapping tables: bump its version when Mapping changes (cache-shapes.test.ts) */
export const MAPPING_CACHE_PREFIX = "libmap:v1:";

export interface Mapping {
  /** null: no IMDb id (unmapped, or TMDB knows the title without one) */
  imdbId: string | null;
  /** display name / poster / year from TMDB or Kitsu; null on a miss */
  name: string | null;
  poster: string | null;
  year: number | null;
  /** ms since epoch of the lookup */
  at: number;
}

export type MappingTable = Record<string, Mapping>;

export interface MappingStore {
  load(): Promise<MappingTable>;
  save(table: MappingTable): Promise<void>;
}

/** one KV entry per account (by key hash) and type, keyed by torrent hash inside */
export function mappingStore(
  cache: SourceCache,
  accountHash: string,
  type: MediaType,
): MappingStore {
  const key = `${MAPPING_CACHE_PREFIX}${type}:${accountHash}`;
  return {
    load: async () => (await cache.get<MappingTable>(key)) ?? {},
    save: (table) => cache.put(key, table, MAPPING_STORE_TTL_S),
  };
}

/**
 * What the table knows about a group: a mapping (any torrent of the group), "miss" when
 * every torrent was looked up without success recently, null when a lookup is due.
 */
export function knownMapping(
  group: LibraryGroup,
  table: MappingTable,
  now: number,
): Mapping | "miss" | null {
  const known = group.entries.map((e) => table[e.item.hash]).filter((m) => m !== undefined);
  const hit = known.find((m) => m.imdbId) ?? known.find((m) => m.name);
  if (hit) return hit;
  const fresh = known.some((m) => now - m.at < MAPPING_RETRY_S * 1000);
  return fresh && known.length > 0 ? "miss" : null;
}

/** fetch that counts its calls and refuses once `max` is spent */
export function budgetFetch(base: typeof fetch, max: number) {
  let used = 0;
  const counted = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (used >= max) return Promise.reject(new Error("library catalog: lookup budget spent"));
    used++;
    return base(input, init);
  }) as typeof fetch;
  return { fetch: counted, used: () => used, max };
}

export interface MatcherDeps {
  tmdb: TmdbSearch | null;
  ids: AnimeIdResolver | null;
  fetch?: typeof fetch;
}

/** TMDB first; Kitsu + anime ids for anime-looking names TMDB has no IMDb id for */
export async function matchGroup(
  group: LibraryGroup,
  deps: MatcherDeps,
): Promise<TitleMatch | null> {
  let found = deps.tmdb ? await deps.tmdb.find(group.type, group.title, group.year) : null;
  const newest = group.entries[0];
  if (
    !found?.imdbId &&
    deps.ids &&
    newest &&
    looksLikeAnime(newest.item.name, newest.parsed.seasons, newest.parsed.episodes)
  ) {
    const anime = await findAnime(group.type, group.title, group.year, {
      ids: deps.ids,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    });
    if (anime && (anime.imdbId || !found)) found = anime;
  }
  return found;
}

/**
 * Looks up the groups still unknown, in order, while the budget can pay for one more
 * worst-case lookup; records each outcome for every torrent of the group. Failed lookups
 * (network, rate limit) are not recorded. Returns how many lookups ran.
 */
export async function mapGroups(
  groups: readonly LibraryGroup[],
  table: MappingTable,
  deps: {
    match: (g: LibraryGroup) => Promise<TitleMatch | null>;
    budget: { used(): number; max: number };
    now: number;
    concurrency?: number;
  },
): Promise<number> {
  const todo = groups.filter((g) => knownMapping(g, table, deps.now) === null);
  let next = 0;
  let reserved = 0;
  let ran = 0;
  const worker = async () => {
    while (next < todo.length) {
      if (deps.budget.used() + reserved + MAX_FETCHES_PER_LOOKUP > deps.budget.max) return;
      const group = todo[next++] as LibraryGroup;
      reserved += MAX_FETCHES_PER_LOOKUP;
      ran++;
      try {
        const found = await deps.match(group);
        const m: Mapping = {
          imdbId: found?.imdbId ?? null,
          name: found?.name ?? null,
          poster: found?.poster ?? null,
          year: found?.year ?? null,
          at: deps.now,
        };
        for (const e of group.entries) table[e.item.hash] = m;
      } catch {
        // not recorded: tried again on a later page view
      } finally {
        // what this lookup spent is counted by used() now
        reserved -= MAX_FETCHES_PER_LOOKUP;
      }
    }
  };
  const n = Math.max(1, Math.min(deps.concurrency ?? MAP_CONCURRENCY, todo.length));
  await Promise.all(Array.from({ length: n }, worker));
  return ran;
}

/** the table without torrents that left the library (keeps the entry small) */
export function pruneTable(table: MappingTable, hashes: ReadonlySet<string>): MappingTable {
  return Object.fromEntries(Object.entries(table).filter(([h]) => hashes.has(h)));
}
