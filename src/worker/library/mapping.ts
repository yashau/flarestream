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
/**
 * Key prefix of the mapping tables: bump its version when Mapping changes (cache-shapes.test.ts).
 * v2: v1 tables could hold misses that weren't real answers (no TMDB key, titles the
 * matcher read too strictly); they are left behind and every title is looked up again.
 * v3: v2 tables hold misses for names read on Workers with the year left in the title
 * ("Braveheart 1995": engine/title.ts read the clock at module load); dropped the same way.
 */
export const MAPPING_CACHE_PREFIX = "libmap:v3:";
/** tables kept in this isolate (KV reads can lag a write by up to a minute) */
const MEMO_MAX = 64;

export interface Mapping {
  /** null: no IMDb id (unmapped, or TMDB knows the title without one) */
  imdbId: string | null;
  /** display name / poster / year from TMDB or Kitsu; null on a miss */
  name: string | null;
  poster: string | null;
  year: number | null;
  /** ms since epoch of the lookup */
  at: number;
  /** the lookup failed (network, budget, no TMDB key): not an answer, tried again first-in-line last */
  failed?: true;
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
    async load() {
      const stored = (await cache.get<MappingTable>(key)) ?? {};
      const memo = tableMemo.get(key);
      if (!memo) return stored;
      // whichever answer is newer per torrent: a KV read may still return the older table
      const table = { ...stored };
      for (const [hash, m] of Object.entries(memo)) {
        const seen = table[hash];
        if (!seen || seen.at < m.at) table[hash] = m;
      }
      return table;
    },
    async save(table) {
      tableMemo.delete(key);
      tableMemo.set(key, { ...table });
      if (tableMemo.size > MEMO_MAX) tableMemo.delete(tableMemo.keys().next().value as string);
      await cache.put(key, table, MAPPING_STORE_TTL_S);
    },
  };
}

const tableMemo = new Map<string, MappingTable>();

/** forgets the isolate's tables (tests) */
export function clearMappingMemo(): void {
  tableMemo.clear();
}

const answered = (m: Mapping) => m.failed !== true;
const isFresh = (m: Mapping, now: number) => now - m.at < MAPPING_RETRY_S * 1000;

/**
 * What the table knows about a group: a mapping (any torrent of the group), "miss" when
 * the group was looked up recently and nothing matched, null when nothing is known.
 */
export function knownMapping(
  group: LibraryGroup,
  table: MappingTable,
  now: number,
): Mapping | "miss" | null {
  const known = group.entries
    .map((e) => table[e.item.hash])
    .filter((m): m is Mapping => m !== undefined && answered(m));
  const hit = known.find((m) => m.imdbId) ?? known.find((m) => m.name);
  if (hit) return hit;
  return known.some((m) => isFresh(m, now)) ? "miss" : null;
}

/**
 * The group needs a lookup: no IMDb id known, and no recent answer (a TMDB-only or Kitsu
 * name without an IMDb id is asked again after MAPPING_RETRY_S, like a miss).
 */
export function lookupDue(group: LibraryGroup, table: MappingTable, now: number): boolean {
  const known = group.entries
    .map((e) => table[e.item.hash])
    .filter((m): m is Mapping => m !== undefined && answered(m));
  if (known.some((m) => m.imdbId)) return false;
  return !known.some((m) => isFresh(m, now));
}

/** the group's last lookup failed (it waits behind groups never tried) */
const lastFailed = (group: LibraryGroup, table: MappingTable) =>
  group.entries.some((e) => table[e.item.hash]?.failed === true);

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
  const anime =
    deps.ids !== null &&
    newest !== undefined &&
    looksLikeAnime(newest.item.name, newest.parsed.seasons, newest.parsed.episodes);
  // nobody to ask is not an answer: a miss is only recorded when a search came back empty
  if (!deps.tmdb && !anime) throw new Error("library catalog: no title search configured");
  if (!found?.imdbId && anime && deps.ids) {
    const kitsu = await findAnime(group.type, group.title, group.year, {
      ids: deps.ids,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    });
    if (kitsu && (kitsu.imdbId || !found)) found = kitsu;
  }
  return found;
}

/**
 * Looks up the groups due (lookupDue), in order but those whose last lookup failed last,
 * while the budget can pay for one more worst-case lookup; records each answer for every
 * torrent of the group. A failed lookup (network, rate limit, budget, no TMDB key) is
 * marked `failed`, which is not an answer: the group stays due, behind the others, so one
 * failing title can't hold up the rest. Returns how many lookups ran.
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
  const due = groups.filter((g) => lookupDue(g, table, deps.now));
  const todo = [
    ...due.filter((g) => !lastFailed(g, table)),
    ...due.filter((g) => lastFailed(g, table)),
  ];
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
        // not an answer: the group stays due, behind groups not tried yet; an earlier
        // answer for a torrent (a name without an IMDb id) is kept
        const failed: Mapping = {
          imdbId: null,
          name: null,
          poster: null,
          year: null,
          at: deps.now,
          failed: true,
        };
        for (const e of group.entries) {
          const seen = table[e.item.hash];
          if (!seen || seen.failed) table[e.item.hash] = failed;
        }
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
