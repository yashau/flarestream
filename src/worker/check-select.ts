/**
 * Which candidates the debrid cache check sees (pipeline step 4, plus one bounded second
 * round in step 6), and which checked ones make the ranked pool (step 7).
 *
 * FlareStream adds no quotas of its own: the person's list is what their addon's sort ranks
 * best, limited only by the addon's own maxResults, maxPerResolution and maxPerLanguage
 * (0: unlimited), applied after ranking. The cache check follows the same priority:
 *
 * - The addon's hard filters and the same-release collapse run before (pipeline.ts), so
 *   nothing a filter would drop and no duplicate takes a place.
 * - The candidates are walked best first (the addon's sort) and taken in that order. A
 *   candidate is skipped only when the addon's caps could not show it: its resolution (or
 *   capped language) already has enough better candidates checked to fill its cap, allowing
 *   for cache misses (CACHE_MISS_FACTOR checked per place; a bound, not a quota). The walk
 *   stops once the checked candidates can fill maxResults the same way, or at the budget:
 *   what the provider answers in CHECK_REQUESTS_FIRST request(s) (its descriptor's
 *   cacheCheckBatch). A provider without a cache check costs no request; its budget
 *   (UNCHECKED_BUDGET) only bounds the work after the cut.
 * - Releases whose cache state is already as good as known (in the account's library, or
 *   said cached by the learned database or a source) take no budget: they fill their places
 *   in the walk and ride in the check only while room is left (for the file list).
 * - After the check, when the uncached left places the caps still leave open, one more
 *   request asks for the next unchecked candidates, again best first (secondRound), so a
 *   search makes at most CHECK_REQUESTS_MAX cache-check requests.
 *
 * The pool (poolByRank) keeps the checked releases in rank order, the best REFILL_POOL_MAX.
 */
import type { DebridProviderId } from "@shared/api.ts";
import { DEBRID_PROVIDER_INFO } from "@shared/debrid-providers.ts";
import type { FilterProfile } from "@shared/filters.ts";
import type { Candidate } from "./core/types.ts";

/**
 * Candidates checked per place of a cap: the place still fills when a third of them are
 * cached. A bound on what the check takes, never a reservation.
 */
export const CACHE_MISS_FACTOR = 3;
/** cache-check requests the first round may use */
export const CHECK_REQUESTS_FIRST = 1;
/** cache-check requests one search may use in all: the first round plus one for open places */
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

/** the bucket of maxPerLanguage a release counts under */
export type LanguageOf = (c: Candidate) => string;

const keyOf = (c: Candidate) => c.infoHash.toLowerCase();

/**
 * The places of the person's list that candidates walked best first can expect to fill,
 * under the addon's own caps. Counted in 1/CACHE_MISS_FACTOR places (integers): a release
 * known to show fills a whole place, an unchecked one sent to the check a 1/CACHE_MISS_FACTOR
 * place, by expectation.
 */
class Places {
  private readonly res = new Map<string, number>();
  private readonly lang = new Map<string, number>();
  private filled = 0;
  private readonly resCap: number;
  private readonly langCap: number;
  private readonly limits: ListLimits;
  private readonly languageOf: LanguageOf;

  constructor(limits: ListLimits, languageOf: LanguageOf) {
    this.limits = limits;
    this.languageOf = languageOf;
    const perLanguage = limits.maxPerLanguage ?? 0;
    this.resCap = limits.maxPerResolution > 0 ? limits.maxPerResolution : 0;
    this.langCap = perLanguage > 0 ? perLanguage : 0;
  }

  /** the list's places are all expected filled */
  full(): boolean {
    return this.filled >= this.limits.maxResults * CACHE_MISS_FACTOR;
  }

  /** why `c` could not take a place the caps leave open (null: it can) */
  blocked(c: Candidate): string | null {
    const r = c.parsed.resolution;
    if (this.resCap > 0 && (this.res.get(r) ?? 0) >= this.resCap * CACHE_MISS_FACTOR) {
      return `enough better ${r} releases are checked to fill its ${this.resCap} places`;
    }
    const l = this.languageOf(c);
    if (this.langCap > 0 && (this.lang.get(l) ?? 0) >= this.langCap * CACHE_MISS_FACTOR) {
      return `enough better ${l} releases are checked to fill its ${this.langCap} places`;
    }
    return null;
  }

  /** `c` fills `units` (1/CACHE_MISS_FACTOR places), as far as its caps leave room */
  add(c: Candidate, units: number): void {
    const r = c.parsed.resolution;
    const l = this.languageOf(c);
    const roomOf = (have: number, cap: number) =>
      cap > 0 ? Math.max(0, cap * CACHE_MISS_FACTOR - have) : units;
    const n = Math.min(
      units,
      roomOf(this.res.get(r) ?? 0, this.resCap),
      roomOf(this.lang.get(l) ?? 0, this.langCap),
    );
    this.res.set(r, (this.res.get(r) ?? 0) + n);
    if (this.langCap > 0) this.lang.set(l, (this.lang.get(l) ?? 0) + n);
    this.filled += n;
  }
}

export interface Spread {
  /** sent to the check, best first */
  taken: Candidate[];
  /** likely-cached releases kept outside the budget (check them only with room left) */
  riding: Candidate[];
  /** why each release that was not taken was left out, by lowercase info hash (or pending key) */
  cut: Map<string, string>;
}

/** 1-based place of each item within its resolution, in rank order */
function resolutionPlaces(ranked: readonly Candidate[]): number[] {
  const seen = new Map<string, number>();
  return ranked.map((c) => {
    const n = (seen.get(c.parsed.resolution) ?? 0) + 1;
    seen.set(c.parsed.resolution, n);
    return n;
  });
}

/**
 * The first round: which of the filtered, collapsed, ranked releases (best first) go to the
 * cache check (`taken`, at most `budget`, in rank order), and the likely-cached ones that ride
 * along (`riding`).
 */
export function checkSpread(
  ranked: readonly Candidate[],
  budget: number,
  limits: ListLimits,
  languageOf: LanguageOf,
): Spread {
  const places = new Places(limits, languageOf);
  const at = resolutionPlaces(ranked);
  const taken: Candidate[] = [];
  const riding: Candidate[] = [];
  const cut = new Map<string, string>();
  ranked.forEach((c, i) => {
    if (likelyCached(c)) {
      riding.push(c);
      if (!places.blocked(c)) places.add(c, CACHE_MISS_FACTOR);
      return;
    }
    const why =
      taken.length >= budget
        ? `past the ${budget} releases one cache-check request takes`
        : places.full()
          ? `enough better releases are checked to fill the ${limits.maxResults} places`
          : places.blocked(c);
    if (why) {
      cut.set(keyOf(c), `#${at[i] ?? 0} at ${c.parsed.resolution}; ${why}`);
      return;
    }
    taken.push(c);
    places.add(c, 1);
  });
  return { taken, riding, cut };
}

/** fills a place after the check: it can show under the addon's filters */
function usable(c: Candidate, cachedOnly: boolean): boolean {
  return c.inLibrary === true || c.cached !== false || !cachedOnly;
}

/**
 * The second round: the first round's ranked releases are walked again, best first. A checked
 * release that can show fills its place; an unchecked one with a known hash is asked for when
 * a place it could take is still open, until the list's places are expected filled or `batch`
 * are asked (one request). Nothing when every place is filled (always so without cachedOnly:
 * uncached ones still show).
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
  const places = new Places(limits, languageOf);
  const out: Candidate[] = [];
  for (const c of ranked) {
    if (places.full() || out.length >= batch) break;
    const done = checked.get(keyOf(c));
    if (done || likelyCached(c)) {
      if (usable(done ?? c, cachedOnly) && !places.blocked(c)) places.add(c, CACHE_MISS_FACTOR);
    } else if (/^[0-9a-f]{40}$/.test(keyOf(c)) && !places.blocked(c)) {
      out.push(c);
      places.add(c, 1);
    }
  }
  return out;
}

/**
 * The pool: the best `max` of `ranked` (best first), in rank order. The addon's caps apply
 * when serving.
 */
export function poolByRank(
  ranked: readonly Candidate[],
  max: number,
): { kept: Candidate[]; cut: Map<string, string> } {
  const cut = new Map<string, string>();
  ranked.slice(max).forEach((c, i) => {
    cut.set(keyOf(c), `#${max + i + 1} by rank; past the pool's ${max}`);
  });
  return { kept: ranked.slice(0, max), cut };
}
