/**
 * Stream search pipeline for one addon + request:
 *   meta -> Prowlarr -> parse/match -> pre-filter -> resolve hashes -> debrid availability
 *   -> pick file -> final filter/rank -> format, cached in KV.
 */
import type { DebridProviderId, PreviewStream } from "@shared/api.ts";
import type { FilterProfile } from "@shared/filters.ts";
import type {
  Candidate,
  MediaMeta,
  MediaRequest,
  ParsedRelease,
  SourceResult,
  StremioStream,
} from "./core/types.ts";
import type { AddonRecord } from "./db/repo.ts";
import type { AppDeps } from "./deps.ts";
import { sha256Hex } from "./lib/crypto.ts";
import { errorMessage, metaConfig, prowlarrConfig, redact, type AppEnv } from "./lib/env.ts";

/** time budget for the Prowlarr search */
export const SEARCH_BUDGET_MS = 9_000;
/** time budget for resolving info hashes from .torrent / magnet redirects */
export const HASH_BUDGET_MS = 5_000;
/** max results whose hash we resolve (each may cost a request) */
export const HASH_RESOLVE_LIMIT = 40;
/** generous cap for the first (cheap) filter pass */
export const PREFILTER_MAX_RESULTS = 100;
export const CACHE_TTL_S = 15 * 60;
/** empty or partially failed results are cached briefly (KV minimum TTL is 60 s) */
export const EMPTY_CACHE_TTL_S = 2 * 60;
const CACHE_VERSION = 1;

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
}

export interface SearchOutput {
  meta: MediaMeta | null;
  streams: StremioStream[];
  /** source results before any filtering */
  totalFound: number;
  previewRows: PreviewStream[];
  /** non-fatal problems, already redacted (recorded as error events by the routes) */
  warnings: string[];
  fromCache: boolean;
}

function withBudget(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const t = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, t]) : t;
}

export function playUrl(
  origin: string,
  token: string,
  infoHash: string,
  filename: string,
  q: { s: number | null; e: number | null; f: string | null | undefined },
): string {
  const params = new URLSearchParams();
  if (q.s !== null) params.set("s", String(q.s));
  if (q.e !== null) params.set("e", String(q.e));
  if (q.f) params.set("f", q.f);
  const qs = params.toString();
  return `${origin}/u/${token}/play/${infoHash}/${encodeURIComponent(filename)}${qs ? `?${qs}` : ""}`;
}

export async function cacheKey(input: SearchInput): Promise<string> {
  const { addon, account, origin, req } = input;
  const fingerprint = await sha256Hex(
    JSON.stringify([CACHE_VERSION, addon.filters, addon.name, addon.token, account.id, origin]),
  );
  return `streams:${addon.id}:${fingerprint.slice(0, 16)}:${req.type}:${req.rawId}`;
}

type CachedOutput = Omit<SearchOutput, "fromCache">;

export async function searchStreams(input: SearchInput): Promise<SearchOutput> {
  const { env, useCache = true } = input;
  const key = useCache ? await cacheKey(input) : null;
  if (key) {
    try {
      const hit = await env.CACHE.get<CachedOutput>(key, "json");
      if (hit) return { ...hit, fromCache: true };
    } catch {
      // cache read failures are not fatal
    }
  }
  const out = await runPipeline(input);
  if (key) {
    const ttl =
      out.streams.length === 0 || out.warnings.length > 0 ? EMPTY_CACHE_TTL_S : CACHE_TTL_S;
    try {
      await env.CACHE.put(key, JSON.stringify(out), { expirationTtl: ttl });
    } catch {
      // ignore: caching is an optimisation
    }
  }
  return { ...out, fromCache: false };
}

async function runPipeline(input: SearchInput): Promise<CachedOutput> {
  const { addon, account, req, env, deps, origin, signal } = input;
  const { engine, integrations } = deps;
  const warnings: string[] = [];
  const warn = (what: string, err: unknown) =>
    warnings.push(redact(`${what}: ${errorMessage(err)}`, env, [account.apiKey]));
  const empty = (meta: MediaMeta | null): CachedOutput => ({
    meta,
    streams: [],
    totalFound: 0,
    previewRows: [],
    warnings,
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

  // 2. sources
  const prowlarr = prowlarrConfig(env);
  if (!prowlarr) {
    warnings.push("Prowlarr is not configured");
    return empty(meta);
  }
  let results: SourceResult[];
  try {
    const source = integrations.createProwlarrSource(prowlarr);
    results = await source.search(meta, req, withBudget(signal, SEARCH_BUDGET_MS));
  } catch (err) {
    warn("Prowlarr search failed", err);
    return empty(meta);
  }
  const totalFound = results.length;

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
    matching.push({ infoHash: result.infoHash ?? `pending:${i}`, result, parsed, cached: null });
  });

  // 4. cheap pre-filter before spending requests on hash resolution
  const preProfile: FilterProfile = {
    ...addon.filters,
    cachedOnly: false,
    maxResults: PREFILTER_MAX_RESULTS,
    maxPerResolution: 0,
  };
  const pre = engine.applyFilters(matching, preProfile, req, meta);

  // 5. info hashes
  let resolved: SourceResult[];
  try {
    resolved = await integrations.resolveInfoHashes(
      pre.map((c) => c.result),
      { limit: HASH_RESOLVE_LIMIT, signal: withBudget(signal, HASH_BUDGET_MS), prowlarr },
    );
  } catch (err) {
    warn("hash resolution failed", err);
    resolved = pre.map((c) => c.result).filter((r) => r.infoHash);
  }
  const byHash = new Map<string, Candidate>();
  for (const result of resolved) {
    const hash = result.infoHash?.toLowerCase();
    if (!hash || !/^[0-9a-f]{40}$/.test(hash) || byHash.has(hash)) continue;
    byHash.set(hash, { infoHash: hash, result, parsed: parse(result.title), cached: null });
  }
  const candidates = [...byHash.values()];
  if (candidates.length === 0) return { ...empty(meta), totalFound };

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
        });
        if (file) c.file = file;
      }
    }
  } catch (err) {
    warn("debrid availability check failed", err);
  }

  // 7. final filter + format
  const final = engine.applyFilters(candidates, addon.filters, req, meta);
  const streams: StremioStream[] = [];
  const previewRows: PreviewStream[] = [];
  for (const c of final) {
    const filename = c.file?.name ?? c.result.title;
    const url = playUrl(origin, addon.token, c.infoHash, filename, {
      s: req.season,
      e: req.episode,
      f: c.file?.id,
    });
    const stream = engine.formatStream(c, { addonName: addon.name, playUrl: url, meta, req });
    streams.push(stream);
    previewRows.push({
      name: stream.name,
      description: stream.description,
      cached: c.cached,
      release: c.result.title,
      sizeBytes: c.file?.sizeBytes ?? c.result.sizeBytes,
    });
  }
  return { meta, streams, totalFound, previewRows, warnings };
}
