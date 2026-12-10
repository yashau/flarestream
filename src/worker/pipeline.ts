/**
 * Stream search pipeline for one addon + request:
 *   meta -> sources -> parse/match -> filters + what the cache check takes (check-select.ts)
 *   -> resolve hashes -> debrid availability (one request, plus one for places left open)
 *   -> pick file -> final filter/rank into a pool (KV-cached, pool-cache.ts)
 *   -> per request: drop failed hashes, apply the addon's limits, format the served entries.
 *
 * Outbound connections: a Worker invocation may hold 6 connections at once (fetch, KV and
 * Cache API calls all count). The stages run strictly one after another, and each stage
 * caps its own fan-out at MAX_OUTBOUND_CONNECTIONS (5, lib/http.ts): meta lookups are
 * sequential, the sources share one pool of 5 connections, hash resolution 5 workers, TorBox
 * availability 3 batches. So one search never has more than 5 fetches in flight, which
 * leaves a connection free for the request's own KV/Cache API bookkeeping.
 * (pipeline-concurrency.test.ts checks this against the real integrations.)
 *
 * Caching (pool-cache.ts): pools are kept in KV and served immediately; how soon a cached
 * pool is searched again depends on the title (freshness.ts), and a search too slow for the
 * request finishes in the background (waitUntil), so clients with short timeouts (Nuvio
 * auto-play) always get a fast answer.
 */
import type { DebridProviderId, PreviewStream } from "@shared/api.ts";
import type { FilterProfile } from "@shared/filters.ts";
import type {
  Candidate,
  DebridFile,
  MediaMeta,
  MediaRequest,
  ParsedRelease,
  RankHints,
  ResolveErrorCode,
  SourceResult,
  StremioStream,
} from "./core/types.ts";
import {
  checkBatch,
  checkBudget,
  checkSpread,
  poolByRank,
  secondRound,
  type LanguageOf,
} from "./check-select.ts";
import type { AddonRecord, Repo } from "./db/repo.ts";
import { DebridError } from "./debrid/common.ts";
import type { AppDeps } from "./deps.ts";
import { limitLanguage } from "./engine/preferences.ts";
import { debridTier, rankingLanguages } from "./engine/rank.ts";
import type { SearchExplain } from "./explain.ts";
import { FRESHNESS, freshnessOf, type Freshness } from "./freshness.ts";
import { keepPinned, pinnedFirst, withPinned } from "./pack-pin.ts";
import { errorMessage, metaConfig, redact, type AppEnv } from "./lib/env.ts";
import { cachedPool, poolCacheKey, type ServedPool } from "./pool-cache.ts";
import { learnedEntries, freshAfter } from "./sources/learned.ts";
import { mergeDuplicates } from "./sources/merge.ts";
import { collapseGroups, titleScore } from "./sources/same-release.ts";
import { poolWithTwins, preCollapse } from "./sources/twins.ts";
import type { SourceRun } from "./sources/run.ts";
import { searchAllSources } from "./sources/search.ts";
import { REFILL_POOL_MAX, withLimits, withoutFailed, type StreamPool } from "./stream-pool.ts";

/** time budget for searching every source */
export const SEARCH_BUDGET_MS = 9_000;
/** time budget for resolving info hashes from .torrent / magnet redirects */
export const HASH_BUDGET_MS = 5_000;
/** max results whose hash we resolve (each may cost a request) */
export const HASH_RESOLVE_LIMIT = 40;

export interface SearchInput {
  addon: AddonRecord;
  account: { id: string; provider: DebridProviderId; apiKey: string };
  req: MediaRequest;
  env: AppEnv;
  deps: AppDeps;
  /** e.g. "https://flare.example.com" */
  origin: string;
  signal?: AbortSignal;
  /** read/write the KV cache (default true; the admin preview bypasses it) */
  useCache?: boolean;
  /** clock, ms (default Date.now) */
  now?: () => number;
  /** schedules work after the response (waitUntil); without it stale entries are not refreshed */
  background?: (work: () => Promise<unknown>) => void;
  /**
   * Which of these info hashes recently failed to play (dead, blocked, ...); those streams are
   * dropped before the addon's result limits, so the next-ranked streams take their place.
   * Called once per request, also for cached results.
   */
  failedHashes?: (hashes: string[]) => Promise<Set<string>>;
  /**
   * Configured sources and the learned hash database. Absent: no source is searched and
   * nothing is learned.
   */
  repo?: Repo;
  /**
   * Info hash of the pack this addon last played for the show (title id as in play URLs), or
   * null; series only. That pack is kept through every result cap (pack-pin.ts). Absent: none.
   */
  packPin?: (titleId: string) => Promise<string | null>;
  /** records what became of every candidate (the admin preview's ?explain=1; explain.ts) */
  explain?: SearchExplain;
}

export interface SearchOutput {
  meta: MediaMeta | null;
  streams: StremioStream[];
  /** source results before any filtering */
  totalFound: number;
  previewRows: PreviewStream[];
  /** info hash of each stream (same order as streams / previewRows) */
  hashes: string[];
  /** non-fatal problems, already redacted (recorded as error events by the routes) */
  warnings: string[];
  fromCache: boolean;
  /** true when a cached result was served and a background refresh was scheduled */
  refreshing: boolean;
  /** per-source counts and errors of the search that produced this result */
  sourceRuns?: SourceRun[];
  /** results that matched the requested title / episode (StreamPool.matched) */
  matched?: number;
  /** the debrid account's problem seen by this search (StreamPool.debridIssue) */
  debridIssue?: ResolveErrorCode;
  /** how fresh the title's list must be (freshness.ts), e.g. for client caching */
  freshness: Freshness;
}

function withBudget(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const t = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, t]) : t;
}

/** Query parameters of a play URL (short names keep the URLs short). */
export interface PlayParams {
  /** season / episode of the request */
  s: number | null;
  e: number | null;
  /** debrid file id hint */
  f?: string | null;
  /** absolute episode number (anime) */
  a?: number | null;
  /** air date YYYY-MM-DD (daily shows) */
  d?: string | null;
  /** title id recorded with the play event: IMDb id, else the request's base id (tmdb:/tvdb:) */
  m?: string | null;
}

/** /u/<token>/play/<hash>/<torrent name>?s=&e=&f=&a=&d=&m= */
export function playUrl(
  origin: string,
  token: string,
  infoHash: string,
  torrentName: string,
  q: PlayParams,
): string {
  const params = new URLSearchParams();
  if (q.s !== null) params.set("s", String(q.s));
  if (q.e !== null) params.set("e", String(q.e));
  if (q.f) params.set("f", q.f);
  if (q.a != null) params.set("a", String(q.a));
  if (q.d) params.set("d", q.d);
  if (q.m) params.set("m", q.m);
  const qs = params.toString();
  return `${origin}/u/${token}/play/${infoHash}/${encodeURIComponent(torrentName)}${qs ? `?${qs}` : ""}`;
}

/** "tt123", else "tmdb:5" / "tvdb:7" without the season/episode suffix */
export function titleId(req: MediaRequest, meta: MediaMeta | null): string | null {
  if (req.imdbId ?? meta?.imdbId) return req.imdbId ?? meta?.imdbId ?? null;
  if (req.tmdbId) return `tmdb:${req.tmdbId}`;
  if (req.tvdbId) return `tvdb:${req.tvdbId}`;
  return null;
}

export function cacheKey(input: SearchInput): Promise<string> {
  const { addon, account, req } = input;
  return poolCacheKey({
    addonId: addon.id,
    filters: addon.filters,
    account,
    sourcesStamp: addon.sourcesStamp ?? null,
    req,
  });
}

export async function searchStreams(input: SearchInput): Promise<SearchOutput> {
  const lookup = input.packPin;
  // one pin lookup per request (the pipeline and the serving step both ask)
  const pins = new Map<string, Promise<string | null>>();
  const packPin = lookup
    ? (id: string) => {
        let pin = pins.get(id);
        if (!pin) {
          pin = lookup(id);
          pins.set(id, pin);
        }
        return pin;
      }
    : undefined;
  const pinInput: SearchInput = { ...input, packPin };
  const ranked = await searchPool(pinInput);
  const pool = await withoutFailed(ranked, input.failedHashes);
  const pinned = await pinnedHash(pinInput, pool.meta);
  const p = withLimits(pool, input.addon.filters, pinned);
  input.explain?.served(ranked, pool, p, input.addon.filters);
  return {
    meta: p.meta,
    ...formatPool(input, p),
    totalFound: p.totalFound,
    warnings: p.warnings,
    fromCache: p.fromCache,
    refreshing: p.refreshing,
    sourceRuns: p.sourceRuns,
    ...(p.matched !== undefined ? { matched: p.matched } : {}),
    ...(p.debridIssue ? { debridIssue: p.debridIssue } : {}),
    freshness: freshnessOf(p.meta, (input.now ?? Date.now)()),
  };
}

/** The served entries as Stremio streams (formatted now, so formatting changes apply at once). */
function formatPool(
  input: SearchInput,
  pool: StreamPool,
): Pick<SearchOutput, "streams" | "previewRows" | "hashes"> {
  const { addon, req, origin, deps, account } = input;
  const meta = pool.meta;
  const streams: StremioStream[] = [];
  const previewRows: PreviewStream[] = [];
  const hashes: string[] = [];
  if (!meta) return { streams, previewRows, hashes };
  const m = titleId(req, meta);
  for (const c of pool.candidates) {
    const url = playUrl(origin, addon.token, c.infoHash, c.result.title, {
      s: req.season,
      e: req.episode,
      f: c.file?.id,
      a: meta.absoluteEpisode ?? null,
      d: meta.airDate ?? null,
      m,
    });
    const stream = deps.engine.formatStream(c, {
      addonName: addon.name,
      playUrl: url,
      meta,
      req,
      debrid: account.provider,
      format: addon.filters.format,
    });
    streams.push(stream);
    hashes.push(c.infoHash);
    previewRows.push({
      name: stream.name,
      description: stream.description,
      cached: c.cached,
      release: c.result.title,
      sizeBytes: c.file?.sizeBytes ?? c.result.sizeBytes,
    });
  }
  return { streams, previewRows, hashes };
}

/** the show's pinned pack (lowercase hash), or null; a failing lookup counts as none */
async function pinnedHash(input: SearchInput, meta: MediaMeta | null): Promise<string | null> {
  if (!input.packPin || input.req.type !== "series" || !meta) return null;
  const id = titleId(input.req, meta);
  if (!id) return null;
  try {
    return (await input.packPin(id))?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

async function searchPool(input: SearchInput): Promise<ServedPool> {
  const { env, useCache = true } = input;
  if (!useCache) return { ...(await runPipeline(input)), fromCache: false, refreshing: false };
  const now = input.now ?? Date.now;
  return cachedPool({
    kv: env.CACHE,
    key: await cacheKey(input),
    now,
    background: input.background,
    // shared by every request waiting on it, and may outlive this one: no caller signal
    search: () => runPipeline({ ...input, signal: undefined }),
    bounds: (pool) => FRESHNESS[freshnessOf(pool.meta, now())],
    pinned: (meta) => pinnedHash(input, meta),
    merge: (fresh, previous) => mergePools(input, fresh, previous),
  });
}

/**
 * A refresh during which a source failed: its results plus the previous pool's entries it
 * lacks (what the failed source found last time), ranked again as one pool.
 */
async function mergePools(
  input: SearchInput,
  fresh: StreamPool,
  previous: StreamPool,
): Promise<StreamPool> {
  const seen = new Set(fresh.candidates.map((c) => c.infoHash));
  const extra = previous.candidates.filter((c) => !seen.has(c.infoHash));
  if (extra.length === 0 || !fresh.meta) return fresh;
  const pinned = await pinnedHash(input, fresh.meta);
  return {
    ...fresh,
    ...rankPool(input, fresh.meta, fresh.hints ?? {}, [...fresh.candidates, ...extra], pinned),
  };
}

/** every key of T, optional ones included (so a new field can't be left out by mistake) */
type AllKeys<T> = { [K in keyof Required<T>]: T[K] };

/**
 * What a pool keeps of a candidate: exactly its declared fields (the KV shape is the type,
 * pinned by cache-shapes.test.ts), without the magnet and download URL (never used again).
 */
function slim(c: Candidate): Candidate {
  const r = c.result;
  const result: AllKeys<SourceResult> = {
    infoHash: r.infoHash,
    title: r.title,
    sizeBytes: r.sizeBytes,
    sizeTolerance: r.sizeTolerance,
    seeders: r.seeders,
    origin: r.origin,
    magnet: null,
    downloadUrl: null,
    cached: r.cached,
    origins: r.origins,
    fileIdx: r.fileIdx,
  };
  const file: AllKeys<DebridFile> | undefined = c.file && {
    id: c.file.id,
    name: c.file.name,
    sizeBytes: c.file.sizeBytes,
    videoHash: c.file.videoHash,
  };
  const out: AllKeys<Candidate> = {
    infoHash: c.infoHash,
    result,
    parsed: c.parsed,
    cached: c.cached,
    inLibrary: c.inLibrary,
    file,
  };
  return out;
}

/**
 * Final filter + rank into the pool (the addon's limits are applied when serving); the
 * engine ranks by debrid tier first (in the library, cached, unknown, not cached), then by
 * the addon's sort (engine/rank.ts DEBRID_TIERS_FIRST). Second dedupe pass: the same file /
 * release under different hashes (same-release.ts); the other torrents of a release stay in
 * the pool as hidden backups (sources/twins.ts).
 */
function rankPool(
  input: SearchInput,
  meta: MediaMeta,
  hints: RankHints,
  candidates: Candidate[],
  pinned: string | null,
): Pick<StreamPool, "candidates" | "groups" | "tiers"> {
  const { addon, req } = input;
  const { engine } = input.deps;
  const poolProfile: FilterProfile = {
    ...addon.filters,
    maxResults: REFILL_POOL_MAX,
    maxPerResolution: 0,
    maxPerSource: 0,
  };
  const releases = pinnedFirst(collapseGroups(candidates), pinned);
  const kept = releases.flatMap((g) => g.slice(0, 1));
  // the pool keeps the best releases by the addon's own priority (check-select.ts)
  const pool = poolByRank(
    engine.applyFilters(kept, { ...poolProfile, maxResults: kept.length }, req, meta, hints),
    REFILL_POOL_MAX,
  );
  const final = keepPinned(
    pool.kept,
    kept,
    pinned,
    // the filters win: only a pack that passes them on its own is kept past the cap
    (c) => engine.applyFilters([c], { ...poolProfile, maxResults: 1 }, req, meta).length > 0,
    REFILL_POOL_MAX,
  );
  input.explain?.ranked(releases, final, poolProfile, req, meta, pool.cut);
  const twins = releases.flatMap((g) => g.slice(1));
  const twinsOk = new Set(
    engine
      .applyFilters(twins, { ...poolProfile, maxResults: twins.length }, req, meta, hints)
      .map((c) => c.infoHash),
  );
  const entries = poolWithTwins(releases, final, (t) => twinsOk.has(t.infoHash), REFILL_POOL_MAX);
  return {
    candidates: entries.map((e) => slim(e.item)),
    groups: entries.map((e) => e.group),
    tiers: entries.map((e) => debridTier(e.item)),
  };
}

async function runPipeline(input: SearchInput): Promise<StreamPool> {
  const { addon, account, req, env, deps, signal } = input;
  const now = input.now ?? Date.now;
  const { engine, integrations } = deps;
  const warnings: string[] = [];
  const warn = (what: string, err: unknown) =>
    warnings.push(redact(`${what}: ${errorMessage(err)}`, env, [account.apiKey]));
  let debridIssue: ResolveErrorCode | undefined;
  const empty = (meta: MediaMeta | null): StreamPool => ({
    meta,
    candidates: [],
    groups: [],
    tiers: [],
    totalFound: 0,
    warnings,
    ...(debridIssue ? { debridIssue } : {}),
  });

  // 1. metadata
  let meta: MediaMeta | null;
  try {
    meta = await integrations.createMetaProvider(metaConfig(env)).resolve(req);
  } catch (err) {
    warn("metadata lookup failed", err);
    return empty(null);
  }
  if (!meta) return empty(null);

  // 2. sources: all of them in parallel over one connection pool, merged + deduped by hash
  const stage = await searchAllSources({
    env,
    integrations,
    parse: (t) => engine.parseRelease(t),
    repo: input.repo ?? null,
    account,
    selection: addon.filters.sources,
    meta,
    req,
    signal,
    budgetMs: SEARCH_BUDGET_MS,
    now,
    // a title airing now re-reads its sources sooner (freshness.ts)
    resultsMaxAgeS: FRESHNESS[freshnessOf(meta, now())].sourceMaxAgeS,
  });
  warnings.push(...stage.warnings);
  const sourceRuns = stage.runs;
  // reading the library can show the account is unusable even when nothing else ran
  debridIssue = sourceRuns.find((r) => r.code === "auth" || r.code === "subscription")?.code;
  const results = stage.results;
  // any result whose hash the account already holds, whichever source returned it
  const inLibrary = (hash: string | null) =>
    hash !== null && stage.libraryHashes.has(hash.toLowerCase());
  const totalFound = results.length;
  input.explain?.found(results);
  if (totalFound === 0) return { ...empty(meta), sourceRuns };

  // 3. parse + match (parsed releases are reused after hash resolution, keyed by title)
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

  // 4. the addon's filters (all but cachedOnly) and the same-release collapse, then what the
  // cache check takes, best first by the addon's sort, skipping what its own caps could not
  // show (check-select.ts); duplicates of one release count once (sources/twins.ts)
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
  const pinned = await pinnedHash(input, meta);
  const pre = withPinned(preCollapse(matching, share, budget), matching, pinned);
  input.explain?.prefiltered(matching, pre, preProfile, req, meta, spread.cut);

  // 5. info hashes
  let resolved: SourceResult[];
  try {
    resolved = await integrations.resolveInfoHashes(
      pre.map((c) => c.result),
      { limit: HASH_RESOLVE_LIMIT, signal: withBudget(signal, HASH_BUDGET_MS) },
    );
  } catch (err) {
    warn("hash resolution failed", err);
    resolved = pre.map((c) => c.result).filter((r) => r.infoHash);
  }
  input.explain?.resolved(pre, resolved);
  // results whose hash was only now resolved may be the same torrent: merge, keeping origins
  const byHash = new Map<string, Candidate>();
  for (const result of mergeDuplicates(resolved, (t) => titleScore(parse(t)))) {
    const hash = result.infoHash?.toLowerCase();
    if (!hash || !/^[0-9a-f]{40}$/.test(hash) || byHash.has(hash)) continue;
    const c: Candidate = { infoHash: hash, result, parsed: parse(result.title), cached: null };
    if (inLibrary(hash)) c.inLibrary = true;
    byHash.set(hash, c);
  }
  const candidates = [...byHash.values()];
  const matched = matching.length;
  if (candidates.length === 0) return { ...empty(meta), totalFound, matched, sourceRuns };

  // 6. debrid availability + file selection
  const debrid = integrations.createDebridProvider(account.provider, account.apiKey, {
    selectFile: (files, target) => engine.selectFile(files, target),
    cache: env.CACHE,
  });
  const check = async (list: Candidate[]): Promise<boolean> => {
    try {
      const avail = await debrid.checkAvailability(list.map((c) => c.infoHash));
      for (const c of list) {
        const a = avail.get(c.infoHash);
        if (!a) continue;
        c.cached = a.cached;
        if (a.files && a.files.length > 0) {
          const file = engine.selectFile(a.files, {
            infoHash: c.infoHash,
            type: req.type,
            season: req.season,
            episode: req.episode,
            title: c.result.title,
            absoluteEpisode: meta.absoluteEpisode ?? null,
            airDate: meta.airDate ?? null,
          });
          if (file) c.file = file;
        }
      }
      return true;
    } catch (err) {
      warn("debrid availability check failed", err);
      debridIssue = err instanceof DebridError ? err.code : "provider";
      return false;
    }
  };
  // within the budget: the pinned pack, the picks best first, then the likely-cached ones
  const riding = new Set(spread.riding.map((c) => c.infoHash.toLowerCase()));
  const place = (c: Candidate) => (c.infoHash === pinned ? 0 : riding.has(c.infoHash) ? 2 : 1);
  const first = [...candidates].sort((a, b) => place(a) - place(b)).slice(0, budget);
  const batch = checkBatch(account.provider);
  if ((await check(first)) && batch !== null) {
    // places the uncached left open under the caps: one more request, best first
    const extra = secondRound(
      ranked,
      byHash,
      batch,
      addon.filters,
      addon.filters.cachedOnly,
      languageOf,
    ).map((c): Candidate => {
      const hash = c.infoHash.toLowerCase();
      return {
        ...c,
        infoHash: hash,
        cached: null,
        ...(inLibrary(hash) ? { inLibrary: true } : {}),
      };
    });
    // the first round already answered: a failed extra round only costs its releases
    const answered = debridIssue;
    if (extra.length > 0 && (await check(extra))) candidates.push(...extra);
    else debridIssue = answered;
  }
  input.explain?.checked(candidates);
  learnFrom(input, candidates, meta, now);

  // 7. final filter + rank into the pool
  return {
    meta,
    ...rankPool(input, meta, stage.hints, candidates, pinned),
    totalFound,
    warnings,
    sourceRuns,
    matched,
    hints: stage.hints,
    ...(debridIssue ? { debridIssue } : {}),
  };
}

/** writes what this search saw to the learned database after the response (best-effort) */
function learnFrom(
  input: SearchInput,
  candidates: Candidate[],
  meta: MediaMeta,
  now: () => number,
) {
  const { repo, background, account, req } = input;
  if (!repo || !background) return;
  const entries = learnedEntries(candidates, req, meta);
  const cached = candidates.filter((c) => c.cached === true).map((c) => c.infoHash);
  if (entries.length === 0 && cached.length === 0) return;
  const at = new Date(now()).toISOString();
  const fresh = freshAfter(now());
  background(async () => {
    try {
      await repo.learnHashes(entries, at, fresh);
      await repo.markLearnedCached(account.provider, cached, at, fresh);
    } catch {
      // the learned database is an optimisation; a failed write costs nothing else
    }
  });
}
