/**
 * Usenet streams (TorBox Pro accounts only): TorBox's own Usenet search for the request,
 * cache-checked; only cached NZBs are offered, so a click never starts a real download
 * (no slot, no hourly budget). Non-Pro accounts, other providers and every failure give no
 * usenet streams (silently: they are an extra, never a reason for an error row).
 *
 * Runs after the torrent pipeline (it reuses that search's metadata), one request at a
 * time, inside USENET_BUDGET_MS. The cached-and-matching NZBs of a request are kept in KV
 * for USENET_CACHE_TTL_SECONDS; the addon's filters are applied on every request.
 */
import type {
  Candidate,
  DebridFile,
  MediaMeta,
  MediaRequest,
  SourceResult,
  StremioStream,
  UsenetResult,
} from "./core/types.ts";
import type { DebridProviderId } from "@shared/api.ts";
import type { AddonRecord } from "./db/repo.ts";
import { accountKeyHash } from "./debrid/common.ts";
import type { AppDeps } from "./deps.ts";
import { errorMessage, redact, type AppEnv } from "./lib/env.ts";
import { createKvCache } from "./lib/kv-cache.ts";
import { titleId, type PlayParams } from "./pipeline.ts";

/** time for the whole usenet step (plan check, search, cache check) */
export const USENET_BUDGET_MS = 5_000;
/** most usenet streams one list shows (within the addon's own result limit) */
export const USENET_MAX_STREAMS = 5;
/** how long a request's cached NZBs are reused */
export const USENET_CACHE_TTL_SECONDS = 30 * 60;
export const USENET_CACHE_PREFIX = "usenet:v1:";
/** origin shown on usenet rows */
export const USENET_ORIGIN = "TorBox Usenet";
/** description line marking a usenet row */
export const USENET_NOTE = "📰 Usenet (TorBox)";

/** what the KV cache keeps per cached NZB */
interface CachedNzb {
  r: UsenetResult;
  files: DebridFile[];
}

export interface UsenetStreamsInput {
  addon: AddonRecord;
  account: { provider: DebridProviderId; apiKey: string };
  req: MediaRequest;
  meta: MediaMeta;
  env: AppEnv;
  deps: AppDeps;
  origin: string;
  signal?: AbortSignal;
}

export interface UsenetStreams {
  streams: StremioStream[];
  /** a failure worth recording (redacted); null when fine or skipped */
  warning: string | null;
}

/** /u/<token>/usenet/<hash>/<name>?n=<nzb>&s=&e=&f=&a=&d=&m= */
export function usenetPlayUrl(
  origin: string,
  token: string,
  r: Pick<UsenetResult, "hash" | "title" | "nzb">,
  q: PlayParams,
): string {
  const params = new URLSearchParams({ n: r.nzb });
  if (q.s !== null) params.set("s", String(q.s));
  if (q.e !== null) params.set("e", String(q.e));
  if (q.f) params.set("f", q.f);
  if (q.a != null) params.set("a", String(q.a));
  if (q.d) params.set("d", q.d);
  if (q.m) params.set("m", q.m);
  return `${origin}/u/${token}/usenet/${r.hash}/${encodeURIComponent(r.title)}?${params.toString()}`;
}

/** marks a formatted stream as Usenet: 📰 in the name, a note line, its own binge group */
export function labelUsenet(stream: StremioStream): StremioStream {
  const [first = "", ...rest] = stream.name.split("\n");
  const hints = stream.behaviorHints;
  return {
    ...stream,
    name: [`${first} 📰`, ...rest].join("\n"),
    description: stream.description ? `${stream.description}\n${USENET_NOTE}` : USENET_NOTE,
    ...(hints
      ? {
          behaviorHints: {
            ...hints,
            ...(hints.bingeGroup ? { bingeGroup: `usenet|${hints.bingeGroup}` } : {}),
          },
        }
      : {}),
  };
}

/** Cached, matching NZBs for the request (KV first). Throws on TorBox failures. */
async function cachedNzbs(input: UsenetStreamsInput, signal: AbortSignal): Promise<CachedNzb[]> {
  const { account, req, meta, env, deps } = input;
  const usenet = deps.integrations.createUsenetProvider?.(account.provider, account.apiKey, {
    selectFile: (files, t) => deps.engine.selectFile(files, t),
    cache: env.CACHE,
  });
  if (!usenet || !(await usenet.enabled())) return [];
  const kv = createKvCache(env.CACHE, USENET_CACHE_PREFIX);
  const key = `${await accountKeyHash(account.provider, account.apiKey)}:${req.type}:${req.rawId}`;
  const memo = await kv.get<CachedNzb[]>(key);
  if (memo) return memo;
  const found = (await usenet.search(meta, req, signal)).filter((r) =>
    deps.engine.matchesRequest(deps.engine.parseRelease(r.title), meta, req),
  );
  const cached = found.length > 0 ? await usenet.checkCached(found.map((r) => r.hash)) : null;
  const out: CachedNzb[] = [];
  for (const r of found) {
    const files = cached?.get(r.hash);
    if (files) out.push({ r, files });
  }
  await kv.put(key, out, USENET_CACHE_TTL_SECONDS);
  return out;
}

function toCandidate(n: CachedNzb, input: UsenetStreamsInput): Candidate | null {
  const { req, meta, deps } = input;
  const result: SourceResult = {
    infoHash: n.r.hash,
    title: n.r.title,
    sizeBytes: n.r.sizeBytes,
    seeders: null,
    origin: USENET_ORIGIN,
    magnet: null,
    downloadUrl: null,
    cached: true,
  };
  const c: Candidate = {
    infoHash: n.r.hash,
    result,
    parsed: deps.engine.parseRelease(n.r.title),
    cached: true,
  };
  if (n.files.length > 0) {
    const file = deps.engine.selectFile(n.files, {
      infoHash: n.r.hash,
      type: req.type,
      season: req.season,
      episode: req.episode,
      title: n.r.title,
      absoluteEpisode: meta.absoluteEpisode ?? null,
      airDate: meta.airDate ?? null,
    });
    // a pack without the requested episode is no stream for it
    if (!file) return null;
    c.file = file;
  }
  return c;
}

/** Usenet streams for one request, filtered and ranked by the addon's profile. Never throws. */
export async function usenetStreams(input: UsenetStreamsInput): Promise<UsenetStreams> {
  const { addon, req, meta, env, deps, origin, account } = input;
  if (!deps.integrations.createUsenetProvider) return { streams: [], warning: null };
  const t = AbortSignal.timeout(USENET_BUDGET_MS);
  const signal = input.signal ? AbortSignal.any([input.signal, t]) : t;
  let nzbs: CachedNzb[];
  try {
    nzbs = await cachedNzbs(input, signal);
  } catch (err) {
    const warning = redact(`usenet search failed: ${errorMessage(err)}`, env, [account.apiKey]);
    return { streams: [], warning };
  }
  const byHash = new Map(nzbs.map((n) => [n.r.hash, n.r]));
  const candidates = nzbs
    .map((n) => toCandidate(n, input))
    .filter((c): c is Candidate => c !== null);
  if (candidates.length === 0) return { streams: [], warning: null };
  const profile = {
    ...addon.filters,
    maxResults: Math.min(addon.filters.maxResults, USENET_MAX_STREAMS),
  };
  const m = titleId(req, meta);
  const streams = deps.engine.applyFilters(candidates, profile, req, meta).flatMap((c) => {
    const r = byHash.get(c.infoHash);
    if (!r) return [];
    const playUrl = usenetPlayUrl(origin, addon.token, r, {
      s: req.season,
      e: req.episode,
      f: c.file?.id,
      a: meta.absoluteEpisode ?? null,
      d: meta.airDate ?? null,
      m,
    });
    return labelUsenet(deps.engine.formatStream(c, { addonName: addon.name, playUrl, meta, req }));
  });
  return { streams, warning: null };
}

/** Where usenet rows go: after the leading cached / library rows of the torrent list. */
export function usenetInsertAt(cached: (boolean | null)[]): number {
  const i = cached.findIndex((c) => c !== true);
  return i === -1 ? cached.length : i;
}
