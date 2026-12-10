/**
 * Which candidates the debrid cache check sees (pipeline step 4, plus one bounded second
 * round in step 6), and which checked ones make the ranked pool (step 7).
 *
 * The person's list is limited per resolution (maxPerResolution), per language
 * (maxPerLanguage) and overall (maxResults), and with cachedOnly an uncached release drops
 * out after the check. A cut by one global ranking (its first N) can leave a whole
 * resolution unchecked, so none of it shows however much of it is cached. Instead:
 *
 * - The addon's hard filters and the same-release collapse run before (pipeline.ts), so
 *   nothing a filter would drop and no duplicate takes a slot.
 * - The budget is what the provider answers in CHECK_REQUESTS_FIRST request(s) (its
 *   descriptor's cacheCheckBatch). A provider without a cache check costs no request; its
 *   budget (UNCHECKED_BUDGET) only bounds the work after the cut.
 * - Every bucket that limits the list keeps its own best releases: each resolution
 *   max(cap × CACHE_MISS_FACTOR, an even share of the budget), each language
 *   cap × CACHE_MISS_FACTOR (when maxPerLanguage is set), the whole list
 *   maxResults × CACHE_MISS_FACTOR. Reserved releases are taken by their place relative to
 *   their reservation (a round robin across buckets), the rest of the budget by the rank.
 * - Releases whose cache state is already as good as known (in the account's library, or
 *   said cached by the learned database or a source) take no budget: they count toward their
 *   buckets and ride in the check only while room is left (for the file list).
 * - After the check, a bucket still short of its cap (too many uncached) gets one more
 *   request with its next-best releases (secondRound), so a search makes at most
 *   CHECK_REQUESTS_MAX cache-check requests.
 *
 * The pool (poolSpread) keeps up to REFILL_POOL_MAX of the checked releases the same way,
 * with an even share per resolution that does not depend on the serve-time caps (the pool
 * is cached and served under whatever caps apply then).
 */
import type { DebridProviderId } from "@shared/api.ts";
import { DEBRID_PROVIDER_INFO } from "@shared/debrid-providers.ts";
import type { FilterProfile } from "@shared/filters.ts";
import type { Candidate } from "./core/types.ts";

/**
 * Each capped bucket gets this many times its cap checked: its cap still fills when a third
 * of its best releases are cached.
 */
export const CACHE_MISS_FACTOR = 3;
/** cache-check requests the first round may use */
export const CHECK_REQUESTS_FIRST = 1;
/** cache-check requests one search may use in all: the first round plus one for short buckets */
export const CHECK_REQUESTS_MAX = 2;
/**
 * Providers without a cache check: no request is spent, so the cut only bounds the work after
 * it (file choice, ranking); hash resolution keeps its own limit.
 */
export const UNCHECKED_BUDGET = 500;

export type ListLimits = Pick<FilterProfile, "maxResults" | "maxPerResolution" | "maxPerLanguage">;

/** most hashes per cache-check request (null: the provider has no cache check) */
export function checkBatch(provider: DebridProviderId): number | null {
  const caps = DEBRID_PROVIDER_INFO[provider].capabilities;
  return caps.cacheCheck ? caps.cacheCheckBatch : null;
}

/** how many hashes the first round sends to the cache check */
export function checkBudget(provider: DebridProviderId): number {
  const batch = checkBatch(provider);
  return batch === null ? UNCHECKED_BUDGET : batch * CHECK_REQUESTS_FIRST;
}

/** already as good as known to play at once: no check budget is spent on it */
export function likelyCached(c: Pick<Candidate, "inLibrary" | "result">): boolean {
  return c.inLibrary === true || c.result.cached === true;
}

/** the resolution's cap (0: it does not limit the list) */
function resolutionCap(limits: ListLimits): number {
  return limits.maxPerResolution > 0 ? Math.min(limits.maxPerResolution, limits.maxResults) : 0;
}

function languageCap(limits: ListLimits): number {
  const l = limits.maxPerLanguage ?? 0;
  return l > 0 ? Math.min(l, limits.maxResults) : 0;
}

interface Dim {
  key: (c: Candidate) => string;
  /** releases of the bucket kept ahead of the rank fill (0: none) */
  reserve: number;
}

/** 0-based place of each item within its bucket of `dim`, in rank order */
function places(ranked: readonly Candidate[], dim: Dim): number[] {
  const seen = new Map<string, number>();
  return ranked.map((c) => {
    const k = dim.key(c);
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    return n;
  });
}

export interface Spread {
  /** in priority order: reserved releases round robin, then by rank */
  taken: Candidate[];
  /** likely-cached releases kept outside the budget (check them only with room left) */
  riding: Candidate[];
  /** why each release that was cut was cut, by lowercase info hash (or pending key) */
  cut: Map<string, string>;
}

const keyOf = (c: Candidate) => c.infoHash.toLowerCase();

/**
 * At most `budget` of `ranked` (best first), the reserved places of every dimension first.
 * `free` releases are always kept, outside the budget, but count toward their buckets.
 */
function spread(
  ranked: readonly Candidate[],
  budget: number,
  dims: Dim[],
  free: (c: Candidate) => boolean,
  why: (c: Candidate, place: number) => string,
): Spread {
  const active = dims.filter((d) => d.reserve > 0);
  const at = active.map((d) => places(ranked, d));
  const resPlaces = places(ranked, { key: (c) => c.parsed.resolution, reserve: 1 });
  const priority = ranked.map((_, i) =>
    Math.min(...active.map((d, j) => (at[j]?.[i] ?? 0) / d.reserve)),
  );
  const riding: Candidate[] = [];
  const order: number[] = [];
  ranked.forEach((c, i) => (free(c) ? riding.push(c) : order.push(i)));
  const reserved = (i: number) => (priority[i] ?? Infinity) < 1;
  order.sort((a, b) => {
    const ra = reserved(a);
    const rb = reserved(b);
    if (ra !== rb) return ra ? -1 : 1;
    return ra ? (priority[a] ?? 0) - (priority[b] ?? 0) || a - b : a - b;
  });
  const taken = order.slice(0, Math.max(0, budget)).map((i) => ranked[i] as Candidate);
  const cut = new Map<string, string>();
  for (const i of order.slice(Math.max(0, budget))) {
    const c = ranked[i] as Candidate;
    cut.set(keyOf(c), why(c, (resPlaces[i] ?? 0) + 1));
  }
  return { taken, riding, cut };
}

/** the bucket of maxPerLanguage a release counts under */
export type LanguageOf = (c: Candidate) => string;

function checkDims(
  ranked: readonly Candidate[],
  budget: number,
  limits: ListLimits,
  languageOf: LanguageOf,
): { dims: Dim[]; perResolution: number } {
  const resolutions = new Set(ranked.map((c) => c.parsed.resolution)).size;
  const share = resolutions > 0 ? Math.floor(budget / resolutions) : 0;
  const perResolution = Math.max(resolutionCap(limits) * CACHE_MISS_FACTOR, share);
  return {
    perResolution,
    dims: [
      { key: (c) => c.parsed.resolution, reserve: perResolution },
      { key: languageOf, reserve: languageCap(limits) * CACHE_MISS_FACTOR },
      { key: () => "", reserve: limits.maxResults * CACHE_MISS_FACTOR },
    ],
  };
}

/**
 * The first round: which of the filtered, collapsed, ranked releases go to the cache check
 * (`taken`, at most `budget`), and the likely-cached ones that ride along (`riding`).
 */
export function checkSpread(
  ranked: readonly Candidate[],
  budget: number,
  limits: ListLimits,
  languageOf: LanguageOf,
): Spread {
  const { dims, perResolution } = checkDims(ranked, budget, limits, languageOf);
  return spread(
    ranked,
    budget,
    dims,
    likelyCached,
    (c, place) =>
      `#${place} at ${c.parsed.resolution}; not among the ${budget} checked ` +
      `(${perResolution} kept per resolution)`,
  );
}

/** counts toward its buckets after the check: it can show under the addon's filters */
function usable(c: Candidate, cachedOnly: boolean): boolean {
  return c.inLibrary === true || c.cached !== false || !cachedOnly;
}

/**
 * The second round: after the check, each bucket (resolution, language, the whole list) whose
 * usable releases still fall short of its cap gets its next-best unchecked releases with a
 * known hash, CACHE_MISS_FACTOR per missing place, at most `batch` in all (one request).
 * Nothing when every bucket is full (always so without cachedOnly: uncached ones still show).
 *
 * `ranked`: the first round's ranked releases; `checked`: what the check answered for, by hash.
 */
export function secondRound(
  ranked: readonly Candidate[],
  checked: ReadonlyMap<string, Candidate>,
  batch: number,
  limits: ListLimits,
  cachedOnly: boolean,
  languageOf: LanguageOf,
): Candidate[] {
  // counted in 1/CACHE_MISS_FACTOR places (integers): a usable release fills a whole place,
  // an unchecked one asked for now a 1/CACHE_MISS_FACTOR place, by expectation
  const whole = CACHE_MISS_FACTOR;
  const resCap = resolutionCap(limits) * whole;
  const langCap = languageCap(limits) * whole;
  const have = { res: new Map<string, number>(), lang: new Map<string, number>() };
  const add = (c: Candidate, n: number) => {
    const r = c.parsed.resolution;
    have.res.set(r, (have.res.get(r) ?? 0) + n);
    if (langCap > 0) {
      const l = languageOf(c);
      have.lang.set(l, (have.lang.get(l) ?? 0) + n);
    }
  };
  const open: Candidate[] = [];
  for (const c of ranked) {
    const done = checked.get(keyOf(c));
    if (done) {
      if (usable(done, cachedOnly)) add(c, whole);
    } else if (/^[0-9a-f]{40}$/.test(keyOf(c))) open.push(c);
  }
  /** the list's expected length: each resolution counts up to its cap */
  const listLength = () =>
    [...have.res.values()].reduce((n, v) => n + (resCap > 0 ? Math.min(resCap, v) : v), 0);
  const out: Candidate[] = [];
  for (const c of open) {
    if (out.length >= batch || listLength() >= limits.maxResults * whole) break;
    if (resCap > 0 && (have.res.get(c.parsed.resolution) ?? 0) >= resCap) continue;
    if (langCap > 0 && (have.lang.get(languageOf(c)) ?? 0) >= langCap) continue;
    out.push(c);
    add(c, 1);
  }
  return out;
}

/** the pool's share of each resolution: an even split of `max` (the caps apply when serving) */
export function poolShare(ranked: readonly Candidate[], max: number): number {
  const resolutions = new Set(ranked.map((c) => c.parsed.resolution)).size;
  return resolutions > 0 ? Math.ceil(max / resolutions) : max;
}

/**
 * The pool: at most `max` of `ranked` (best first), each resolution's best `poolShare` kept
 * ahead of the rank fill; returned in rank order.
 */
export function poolSpread(
  ranked: readonly Candidate[],
  max: number,
): { kept: Candidate[]; cut: Map<string, string> } {
  if (ranked.length <= max) return { kept: [...ranked], cut: new Map() };
  const share = poolShare(ranked, max);
  const { taken, cut } = spread(
    ranked,
    max,
    [{ key: (c) => c.parsed.resolution, reserve: share }],
    () => false,
    (c, place) =>
      `#${place} at ${c.parsed.resolution}; not among the pool's ${max} ` +
      `(${share} kept per resolution)`,
  );
  const index = new Map(ranked.map((c, i) => [c, i]));
  return { kept: taken.sort((a, b) => (index.get(a) ?? 0) - (index.get(b) ?? 0)), cut };
}
