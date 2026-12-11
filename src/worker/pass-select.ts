/**
 * Steps 3-4 of a pass (pipeline.ts finishPass): parse + match what the sources found, then
 * the addon's filters (all but cachedOnly), the same-release collapse, and what the cache
 * check takes (check-select.ts). Also run on a snapshot of the sources before the cut
 * (search-run.ts): to send the hashes known so far to the check early, and to see whether
 * what is known cached already fills the addon's caps.
 */
import type { FilterProfile } from "@shared/filters.ts";
import type { Candidate, MediaMeta, ParsedRelease, SourceResult } from "./core/types.ts";
import {
  checkBudget,
  checkSpread,
  likelyCached,
  type LanguageOf,
  type Spread,
} from "./check-select.ts";
import { limitLanguage } from "./engine/preferences.ts";
import { rankingLanguages } from "./engine/rank.ts";
import type { SearchExplain } from "./explain.ts";
import { withPinned } from "./pack-pin.ts";
import type { SearchInput } from "./pipeline.ts";
import type { SourcesStage } from "./sources/search.ts";
import { preCollapse } from "./sources/twins.ts";

export interface Selection {
  /** what the sources found (before any filtering) */
  results: SourceResult[];
  /** results that matched the request (placeholder hashes for unresolved ones) */
  matching: Candidate[];
  /** what goes to hash resolution and the cache check: picks, riding ones, twins, the pin */
  pre: Candidate[];
  /** the collapsed releases after the filters, best first (the addon's sort) */
  ranked: Candidate[];
  spread: Spread;
  /** hashes the first cache-check round takes */
  budget: number;
  languageOf: LanguageOf;
  /** parsed releases, keyed by title (reused after hash resolution) */
  parse: (title: string) => ParsedRelease;
  /** the account already holds this hash */
  inLibrary: (hash: string | null) => boolean;
}

export function selectForCheck(
  input: SearchInput,
  meta: MediaMeta,
  stage: SourcesStage,
  pinned: string | null,
  opts: {
    explain?: SearchExplain;
    step?: (name: string) => ((detail?: string | null) => void) | undefined;
  } = {},
): Selection {
  const { addon, account, req } = input;
  const { engine } = input.deps;
  const { explain, step } = opts;
  const results = stage.results;
  // any result whose hash the account already holds, whichever source returned it
  const inLibrary = (hash: string | null) =>
    hash !== null && stage.libraryHashes.has(hash.toLowerCase());

  // 3. parse + match
  const matchStep = step?.("match");
  const parsedByTitle = new Map<string, ParsedRelease>();
  const parse = (title: string): ParsedRelease => {
    let p = parsedByTitle.get(title);
    if (!p) {
      p = engine.parseRelease(title);
      parsedByTitle.set(title, p);
    }
    return p;
  };
  const matching: Candidate[] = [];
  results.forEach((result, i) => {
    const parsed = parse(result.title);
    if (!engine.matchesRequest(parsed, meta, req)) return;
    // placeholder hash keeps candidates distinct until the real hash is known
    const c: Candidate = {
      infoHash: result.infoHash ?? `pending:${i}`,
      result,
      parsed,
      cached: null,
    };
    if (inLibrary(result.infoHash)) c.inLibrary = true;
    matching.push(c);
  });
  matchStep?.(`${results.length} results, ${matching.length} match`);

  // 4. the addon's filters (all but cachedOnly) and the same-release collapse, then what the
  // cache check takes, best first by the addon's sort, skipping what its own caps could not
  // show (check-select.ts); duplicates of one release count once (sources/twins.ts)
  const preStep = step?.("prefilter");
  const preProfile: FilterProfile = {
    ...addon.filters,
    cachedOnly: false,
    maxPerResolution: 0,
    maxPerSource: 0,
    maxPerLanguage: 0,
  };
  const budget = checkBudget(account.provider);
  const languageOf: LanguageOf = (c) =>
    limitLanguage(rankingLanguages(c, meta), addon.filters.preferredLanguages);
  let ranked: Candidate[] = [];
  let spread = checkSpread([], budget, addon.filters, languageOf);
  const share = (kept: Candidate[]) => {
    ranked = engine.applyFilters(
      kept,
      { ...preProfile, maxResults: kept.length },
      req,
      meta,
      stage.hints,
    );
    spread = checkSpread(ranked, budget, addon.filters, languageOf);
    return [...spread.taken, ...spread.riding];
  };
  // the pack this person last played for the show rides past the caps (pack-pin.ts)
  const pre = withPinned(preCollapse(matching, share, budget), matching, pinned);
  explain?.prefiltered(matching, pre, preProfile, req, meta, spread.cut);
  preStep?.(`${pre.length} to check`);
  return { results, matching, pre, ranked, spread, budget, languageOf, parse, inLibrary };
}

/** the hashes the first cache-check round asks, in order: the pin, the picks, the riding ones */
export function firstRound<T extends Pick<Candidate, "infoHash">>(
  candidates: T[],
  spread: Spread,
  pinned: string | null,
  budget: number,
): T[] {
  const riding = new Set(spread.riding.map((c) => c.infoHash.toLowerCase()));
  const place = (c: T) => (c.infoHash === pinned ? 0 : riding.has(c.infoHash) ? 2 : 1);
  return [...candidates].sort((a, b) => place(a) - place(b)).slice(0, budget);
}

/** How many entries the addon's limits can show at most (maxPerSource: never counted full). */
function capacity(filters: FilterProfile): number {
  if ((filters.maxPerSource ?? 0) > 0) return Number.POSITIVE_INFINITY;
  if (filters.maxPerResolution > 0) {
    return Math.min(filters.maxResults, filters.maxPerResolution * filters.resolutions.length);
  }
  return filters.maxResults;
}

/**
 * Whether the releases already known to play at once (in the library, or said cached by the
 * learned database or a source) fill every place the addon's limits can show: then the
 * answer need not wait for the sources still running. What they find that ranks higher shows
 * on the next request (the full search goes on and stores the complete list).
 */
export function knownFillsCaps(sel: Selection, filters: FilterProfile): boolean {
  const cap = capacity(filters);
  if (!Number.isFinite(cap) || cap <= 0) return false;
  const perRes = new Map<string, number>();
  let shown = 0;
  for (const c of sel.ranked) {
    if (!likelyCached(c)) continue;
    const res = c.parsed.resolution;
    const n = perRes.get(res) ?? 0;
    if (filters.maxPerResolution > 0 && n >= filters.maxPerResolution) continue;
    perRes.set(res, n + 1);
    shown++;
    if (shown >= cap) return true;
  }
  return false;
}
