/**
 * Stream search pipeline for one addon + request:
 *   meta -> sources -> parse/match -> pre-filter -> resolve hashes -> debrid availability
 *   -> pick file -> final filter/rank -> format, cached in KV.
 *
 * Outbound connections: a Worker invocation may hold 6 connections at once (fetch, KV and
 * Cache API calls all count). The stages run strictly one after another, and each stage
 * caps its own fan-out at MAX_OUTBOUND_CONNECTIONS (5, lib/http.ts): meta lookups are
 * sequential, the sources share one pool of 5 connections, hash resolution 5 workers, TorBox
 * availability 3 batches. So one search never has more than 5 fetches in flight, which
 * leaves a connection free for the request's own KV/Cache API bookkeeping.
 * (pipeline-concurrency.test.ts checks this against the real integrations.)
 *
 * Caching: results are kept in KV for up to STREAM_KV_TTL_S and served immediately; when
 * an entry is older than its refresh threshold the search re-runs in the background
 * (waitUntil), so clients with short timeouts (Nuvio auto-play) always get a fast answer.
 */
import type { DebridProviderId, PreviewStream } from "@shared/api.ts";
import type { FilterProfile } from "@shared/filters.ts";
import type {
  Candidate,
  MediaMeta,
  MediaRequest,
  ParsedRelease,
  ResolveErrorCode,
  SourceResult,
  StremioStream,
} from "./core/types.ts";
import type { AddonRecord, Repo } from "./db/repo.ts";
import { DebridError } from "./debrid/common.ts";
import type { AppDeps } from "./deps.ts";
import { debridTier } from "./engine/rank.ts";
import { sha256Hex } from "./lib/crypto.ts";
import { keepPinned, pinnedFirst, withPinned } from "./pack-pin.ts";
import { errorMessage, metaConfig, redact, type AppEnv } from "./lib/env.ts";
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
/** generous cap for the first (cheap) filter pass */
export const PREFILTER_MAX_RESULTS = 100;
/** a complete, non-empty cached result is refreshed in the background after this age */
export const STREAM_REFRESH_AFTER_S = 10 * 60;
/** empty or partially failed results are refreshed sooner */
export const EMPTY_REFRESH_AFTER_S = 60;
/** how long a complete result may be served (stale) from KV */
export const STREAM_KV_TTL_S = 24 * 3600;
/** how long an empty / partial result may be served from KV (KV minimum TTL is 60 s) */
export const EMPTY_KV_TTL_S = 5 * 60;
/** 4: entries hold the ranked pool (REFILL_POOL_MAX) with resolutions, limits applied on serve */
const CACHE_VERSION = 5;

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

export async function cacheKey(input: SearchInput): Promise<string> {
  const { addon, account, origin, req } = input;
  const fingerprint = await sha256Hex(
    JSON.stringify([CACHE_VERSION, addon.filters, addon.name, addon.token, account.id, origin]),
  );
  return `streams:${addon.id}:${fingerprint.slice(0, 16)}:${req.type}:${req.rawId}`;
}

type CachedOutput = StreamPool;
interface CacheEntry {
  /** when the result was computed, ms */
  at: number;
  out: CachedOutput;
  /** the show's pinned pack when the result was computed (pack-pin.ts); absent: none / older entry */
  pinned?: string | null;
}

/**
 * A cached list computed before the show's current pin was set may have cut the pinned pack
 * (pipeline caps): it is recomputed once with the pin. A list computed with the same pin that
 * still lacks the pack (filters hide it, it doesn't cover the episode) is served as it is.
 */
function missesPin(entry: CacheEntry, pinned: string | null): boolean {
  return pinned !== null && !entry.out.hashes.includes(pinned) && entry.pinned !== pinned;
}

const degraded = (out: CachedOutput) => out.streams.length === 0 || out.warnings.length > 0;

/** keys being refreshed in this isolate (one background refresh per key at a time) */
const refreshing = new Set<string>();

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
  const pool = await withoutFailed(await searchPool(pinInput), input.failedHashes);
  const pinned = await pinnedHash(pinInput, pool.meta);
  const p = withLimits(pool, input.addon.filters, pinned);
  return {
    meta: p.meta,
    streams: p.streams,
    totalFound: p.totalFound,
    previewRows: p.previewRows,
    hashes: p.hashes,
    warnings: p.warnings,
    fromCache: p.fromCache,
    refreshing: p.refreshing,
    sourceRuns: p.sourceRuns,
    ...(p.matched !== undefined ? { matched: p.matched } : {}),
    ...(p.debridIssue ? { debridIssue: p.debridIssue } : {}),
  };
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

type ServedPool = StreamPool & Pick<SearchOutput, "fromCache" | "refreshing">;

async function searchPool(input: SearchInput): Promise<ServedPool> {
  const { env, useCache = true, background } = input;
  const now = input.now ?? Date.now;
  const key = useCache ? await cacheKey(input) : null;
  if (!key) return { ...(await runPipeline(input)), fromCache: false, refreshing: false };

  let hit: CacheEntry | null = null;
  try {
    hit = await env.CACHE.get<CacheEntry>(key, "json");
  } catch {
    // cache read failures are not fatal
  }
  const store = async (out: CachedOutput, previous: CacheEntry | null) => {
    // a degraded refresh never replaces a good result (stale-if-error)
    if (previous && degraded(out) && !degraded(previous.out)) return;
    const entry: CacheEntry = { at: now(), out, pinned: await pinnedHash(input, out.meta) };
    try {
      await env.CACHE.put(key, JSON.stringify(entry), {
        expirationTtl: degraded(out) ? EMPTY_KV_TTL_S : STREAM_KV_TTL_S,
      });
    } catch {
      // ignore: caching is an optimisation
    }
  };

  if (hit?.out && !missesPin(hit, await pinnedHash(input, hit.out.meta))) {
    const entry = hit;
    const ageS = (now() - entry.at) / 1000;
    const limit = degraded(entry.out) ? EMPTY_REFRESH_AFTER_S : STREAM_REFRESH_AFTER_S;
    const stale = !(ageS < limit);
    if (stale && background && !refreshing.has(key)) {
      refreshing.add(key);
      background(async () => {
        try {
          // the client request is over: no caller signal for the refresh
          await store(await runPipeline({ ...input, signal: undefined }), entry);
        } finally {
          refreshing.delete(key);
        }
      });
      return { ...entry.out, fromCache: true, refreshing: true };
    }
    return { ...entry.out, fromCache: true, refreshing: false };
  }
  // a miss, or a cached list that may have cut the newly pinned pack
  const out = await runPipeline(input);
  await store(out, hit?.out ? hit : null);
  return { ...out, fromCache: false, refreshing: false };
}

async function runPipeline(input: SearchInput): Promise<CachedOutput> {
  const { addon, account, req, env, deps, origin, signal } = input;
  const now = input.now ?? Date.now;
  const { engine, integrations } = deps;
  const warnings: string[] = [];
  const warn = (what: string, err: unknown) =>
    warnings.push(redact(`${what}: ${errorMessage(err)}`, env, [account.apiKey]));
  let debridIssue: ResolveErrorCode | undefined;
  const empty = (meta: MediaMeta | null): CachedOutput => ({
    meta,
    streams: [],
    totalFound: 0,
    previewRows: [],
    hashes: [],
    resolutions: [],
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

  // 4. cheap pre-filter before spending requests on hash resolution; duplicates of one release
  // count once (sources/twins.ts)
  const preProfile: FilterProfile = {
    ...addon.filters,
    cachedOnly: false,
    maxResults: PREFILTER_MAX_RESULTS,
    maxPerResolution: 0,
  };
  // the pack this person last played for the show rides past the caps (pack-pin.ts)
  const pinned = await pinnedHash(input, meta);
  const pre = withPinned(
    preCollapse(matching, (kept) => engine.applyFilters(kept, preProfile, req, meta, stage.hints)),
    matching,
    pinned,
  );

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
  try {
    const avail = await debrid.checkAvailability(candidates.map((c) => c.infoHash));
    for (const c of candidates) {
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
  } catch (err) {
    warn("debrid availability check failed", err);
    debridIssue = err instanceof DebridError ? err.code : "provider";
  }
  learnFrom(input, candidates, meta, now);

  // 7. final filter + rank into the pool (the addon's limits are applied when serving); the
  // engine ranks by debrid tier first (in the library, cached, unknown, not cached), then by
  // the addon's sort (engine/rank.ts DEBRID_TIERS_FIRST)
  const poolProfile: FilterProfile = {
    ...addon.filters,
    maxResults: REFILL_POOL_MAX,
    maxPerResolution: 0,
  };
  // second dedupe pass: the same file / release under different hashes (same-release.ts);
  // the other torrents of a release stay in the pool as hidden backups (sources/twins.ts)
  const releases = pinnedFirst(collapseGroups(candidates), pinned);
  const kept = releases.flatMap((g) => g.slice(0, 1));
  const final = keepPinned(
    engine.applyFilters(kept, poolProfile, req, meta, stage.hints),
    kept,
    pinned,
    // the filters win: only a pack that passes them on its own is kept past the cap
    (c) => engine.applyFilters([c], { ...poolProfile, maxResults: 1 }, req, meta).length > 0,
    REFILL_POOL_MAX,
  );
  const twins = releases.flatMap((g) => g.slice(1));
  const twinsOk = new Set(
    engine
      .applyFilters(twins, { ...poolProfile, maxResults: twins.length }, req, meta, stage.hints)
      .map((c) => c.infoHash),
  );
  const streams: StremioStream[] = [];
  const previewRows: PreviewStream[] = [];
  const hashes: string[] = [];
  const resolutions: string[] = [];
  const groups: number[] = [];
  const tiers: number[] = [];
  const m = titleId(req, meta);
  const entries = poolWithTwins(releases, final, (t) => twinsOk.has(t.infoHash), REFILL_POOL_MAX);
  for (const { item: c, group } of entries) {
    const url = playUrl(origin, addon.token, c.infoHash, c.result.title, {
      s: req.season,
      e: req.episode,
      f: c.file?.id,
      a: meta.absoluteEpisode ?? null,
      d: meta.airDate ?? null,
      m,
    });
    const stream = engine.formatStream(c, { addonName: addon.name, playUrl: url, meta, req });
    streams.push(stream);
    hashes.push(c.infoHash);
    resolutions.push(c.parsed.resolution);
    groups.push(group);
    tiers.push(debridTier(c));
    previewRows.push({
      name: stream.name,
      description: stream.description,
      cached: c.cached,
      release: c.result.title,
      sizeBytes: c.file?.sizeBytes ?? c.result.sizeBytes,
    });
  }
  return {
    meta,
    streams,
    totalFound,
    previewRows,
    hashes,
    resolutions,
    groups,
    tiers,
    warnings,
    sourceRuns,
    matched,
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
