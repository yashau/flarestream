/**
 * Test doubles for the HTTP app: in-memory KV, fake engine/integrations, app harness.
 * Only imported by *.test.ts files.
 */
import type { ExecutionContext } from "hono";
import { vi } from "vite-plus/test";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { createApp } from "../app.ts";
import type {
  Availability,
  DebridProvider,
  EngineApi,
  IntegrationFactories,
  MediaMeta,
  MediaRequest,
  ParsedRelease,
  ResolveResult,
  SourceResult,
} from "../core/types.ts";
import { MemoryRepo } from "../db/memory-repo.ts";
import { createSource } from "../sources/registry.ts";
import type { AccountRecord, AddonRecord } from "../db/repo.ts";
import { BOOTSTRAP_USER_ID } from "../db/user-store.ts";
import type { SourceRecord } from "../db/source-store.ts";
import type { AppDeps, AppOptions } from "../deps.ts";
import { bytesToBase64, encryptSecret } from "../lib/crypto.ts";
import type { EdgeCache } from "../lib/edge-cache.ts";
import type { AppEnv } from "../lib/env.ts";

export class MemoryKv {
  store = new Map<string, { value: string; ttl: number | undefined }>();
  puts = 0;
  gets = 0;
  async get(key: string, type?: "text" | "json"): Promise<unknown> {
    this.gets++;
    const hit = this.store.get(key);
    if (!hit) return null;
    return type === "json" ? JSON.parse(hit.value) : hit.value;
  }
  async put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void> {
    this.puts++;
    this.store.set(key, { value, ttl: opts?.expirationTtl });
  }
}

/** Cache API stand-in: honours `max-age` against the harness clock. */
export class MemoryEdgeCache implements EdgeCache {
  store = new Map<string, { body: string; headers: [string, string][]; expires: number }>();
  puts = 0;
  readonly #now: () => number;
  constructor(now: () => number) {
    this.#now = now;
  }
  async match(request: Request): Promise<Response | undefined> {
    const hit = this.store.get(request.url);
    if (!hit || hit.expires <= this.#now()) return undefined;
    return new Response(hit.body, { headers: hit.headers });
  }
  async put(request: Request, response: Response): Promise<void> {
    this.puts++;
    const maxAge = /max-age=(\d+)/.exec(response.headers.get("cache-control") ?? "")?.[1];
    this.store.set(request.url, {
      body: await response.text(),
      headers: [...response.headers.entries()],
      expires: this.#now() + Number(maxAge ?? 0) * 1000,
    });
  }
}

export const TEST_ENCRYPTION_KEY = bytesToBase64(new Uint8Array(32).fill(3));
export const TEST_ORIGIN = "https://flare.example.com";
export const API_KEY = "tb-secret-api-key-0001";
export const HASH_A = "a".repeat(40);
export const HASH_B = "b".repeat(40);
export const T0 = Date.parse("2026-12-10T12:00:00.000Z");

export function makeEnv(over: Partial<AppEnv> = {}): AppEnv & { kv: MemoryKv } {
  const kv = new MemoryKv();
  return {
    // DB is never touched: tests inject MemoryRepo
    DB: {} as D1Database,
    CACHE: kv as unknown as KVNamespace,
    kv,
    ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
    TMDB_API_KEY: "tmdb-secret",
    ...over,
  };
}

export function parseMediaRequest(type: string, rawId: string): MediaRequest | null {
  if (type !== "movie" && type !== "series") return null;
  const m = /^(tt\d+|tmdb:(\d+)|tvdb:(\d+))(?::(\d+):(\d+))?$/.exec(rawId);
  if (!m) return null;
  return {
    type,
    rawId,
    imdbId: m[1]?.startsWith("tt") ? m[1] : null,
    tmdbId: m[2] ? Number(m[2]) : null,
    tvdbId: m[3] ? Number(m[3]) : null,
    season: m[4] ? Number(m[4]) : null,
    episode: m[5] ? Number(m[5]) : null,
  };
}

function parseRelease(name: string): ParsedRelease {
  const res = /2160p|1080p|720p/.exec(name)?.[0];
  return {
    title: name.split(".")[0] ?? name,
    year: null,
    resolution: res === "2160p" || res === "1080p" || res === "720p" ? res : "unknown",
    source: "webdl",
    codec: "hevc",
    visual: [],
    audio: [],
    channels: null,
    languages: [],
    seasons: [],
    episodes: [],
    isPack: false,
    isComplete: false,
    group: null,
    isExtra: false,
  };
}

export const fakeEngine: EngineApi = {
  parseRelease,
  matchesRequest: (parsed) => !parsed.title.startsWith("Wrong"),
  selectFile: (files) => files[0] ?? null,
  applyFilters: (cands, profile) =>
    cands.filter((c) => !profile.cachedOnly || c.cached === true).slice(0, profile.maxResults),
  formatStream: (c, ctx) => ({
    name: `${ctx.addonName}\n${c.parsed.resolution}`,
    description: c.result.title,
    url: ctx.playUrl,
  }),
};

export const SAMPLE_META: MediaMeta = {
  type: "series",
  imdbId: "tt0903747",
  tmdbId: 1396,
  title: "Breaking Bad",
  aliases: [],
  year: 2008,
};

export function sourceResult(title: string, infoHash: string | null): SourceResult {
  return {
    infoHash,
    title,
    sizeBytes: 1_000_000,
    seeders: 10,
    origin: "idx",
    magnet: null,
    downloadUrl: infoHash ? null : "https://indexer.example.com/dl/1",
  };
}

export interface FakeIntegrations {
  factories: IntegrationFactories;
  resolveMeta: ReturnType<typeof vi.fn<(req: MediaRequest) => Promise<MediaMeta | null>>>;
  search: ReturnType<typeof vi.fn<() => Promise<SourceResult[]>>>;
  availability: ReturnType<typeof vi.fn<(hashes: string[]) => Promise<Map<string, Availability>>>>;
  resolve: ReturnType<typeof vi.fn<() => Promise<ResolveResult>>>;
  test: ReturnType<typeof vi.fn<() => Promise<{ ok: boolean; detail: string }>>>;
  debridKeys: string[];
  /** every config createMetaProvider was called with */
  metaConfigs: Parameters<IntegrationFactories["createMetaProvider"]>[0][];
}

export function fakeIntegrations(): FakeIntegrations {
  const resolveMeta = vi.fn(async (_req: MediaRequest): Promise<MediaMeta | null> => SAMPLE_META);
  const search = vi.fn(async (): Promise<SourceResult[]> => [
    sourceResult("Breaking.Bad.S01E02.2160p.WEB-DL", HASH_A),
    sourceResult("Breaking.Bad.S01E02.1080p.WEB-DL", null),
    sourceResult("Wrong.Show.S01E02.1080p", HASH_B),
  ]);
  const availability = vi.fn(
    async (hashes: string[]) =>
      new Map<string, Availability>(
        hashes.map((h) => [
          h,
          { cached: true, files: [{ id: "7", name: `${h.slice(0, 4)} ep2.mkv`, sizeBytes: 5 }] },
        ]),
      ),
  );
  const resolve = vi.fn(async (): Promise<ResolveResult> => ({
    status: "ok",
    url: "https://cdn.debrid.example/file.mkv",
    filename: "Breaking.Bad.S01E02.2160p.WEB-DL.mkv",
  }));
  const test = vi.fn(async () => ({ ok: true, detail: "pro plan" }));
  const debridKeys: string[] = [];
  const metaConfigs: Parameters<IntegrationFactories["createMetaProvider"]>[0][] = [];
  const factories: IntegrationFactories = {
    parseMediaRequest,
    createMetaProvider: (cfg) => {
      metaConfigs.push(cfg);
      return { resolve: resolveMeta };
    },
    // the learned source runs for real (over the memory repo); the built-in debrid library is
    // empty (no network); every other source is `search`
    createSource: (spec, ctx) =>
      spec.kind === "learned"
        ? createSource(spec, ctx)
        : spec.kind === "debrid-library"
          ? { id: spec.id, search: async () => [] }
          : { id: spec.id, search },
    resolveInfoHashes: async (results) =>
      results.map((r) => (r.infoHash ? r : { ...r, infoHash: HASH_B })),
    createDebridProvider: (provider, apiKey): DebridProvider => {
      debridKeys.push(apiKey);
      return { id: provider, checkAvailability: availability, resolve, test };
    },
  };
  return { factories, resolveMeta, search, availability, resolve, test, debridKeys, metaConfigs };
}

export function makeExecCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx: ExecutionContext = {
    waitUntil: (p) => void pending.push(p),
    passThroughOnException: () => {},
    props: {},
  };
  /** waits for background work, including work scheduled by background work */
  const flush = async () => {
    let seen = -1;
    while (seen !== pending.length) {
      seen = pending.length;
      await Promise.all(pending);
    }
  };
  return { ctx, flush };
}

/** the configured source every harness starts with (searches go to `integ.search`) */
export const INDEXER_SOURCE_ID = "src-indexer";
/** its short label in warnings and per-source counts */
export const INDEXER_LABEL = "torznab:Indexer";

export function indexerSource(): SourceRecord {
  return {
    id: INDEXER_SOURCE_ID,
    kind: "torznab",
    name: "Indexer",
    enabled: true,
    position: 0,
    config: { url: "https://indexer.example.com/torznab" },
    secretEnc: null,
    keyHint: null,
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0).toISOString(),
  };
}

export function harness(
  opts: {
    deps?: Partial<AppDeps>;
    /** fetch for the provider checks (/api/diagnostics) */
    diagnosticsFetch?: AppOptions["diagnosticsFetch"];
    warmupWaitMs?: AppOptions["warmupWaitMs"];
    /** fetch for the Access JWKS (tests that sign their own Access tokens) */
    jwksFetch?: AppOptions["jwksFetch"];
    /** fetch for the Access sync's Cloudflare API calls */
    accessFetch?: AppOptions["accessFetch"];
    env?: Partial<AppEnv>;
    edgeCache?: boolean;
    /** false: start without the default configured source (indexerSource) */
    indexer?: boolean;
    /** the app's clock (default: a fixed T0 moved by setNow), e.g. Date.now under fake timers */
    clock?: () => number;
  } = {},
) {
  const repo = new MemoryRepo();
  if (opts.indexer !== false) repo.sourceStore.sources.set(INDEXER_SOURCE_ID, indexerSource());
  const integ = fakeIntegrations();
  const deps: AppDeps = {
    engine: fakeEngine,
    integrations: integ.factories,
    builtinTemplates: [],
    ...opts.deps,
  };
  let now = T0;
  const clock = opts.clock ?? (() => now);
  const edge = new MemoryEdgeCache(clock);
  const build = () =>
    createApp(deps, {
      repo: () => repo,
      now: clock,
      edgeCache: () => (opts.edgeCache === false ? null : edge),
      diagnosticsFetch: opts.diagnosticsFetch,
      warmupWaitMs: opts.warmupWaitMs,
      jwksFetch: opts.jwksFetch,
      accessFetch: opts.accessFetch,
    });
  let app = build();
  const env = makeEnv({ ACCESS_TEAM_DOMAIN: "", ...opts.env });
  const exec = makeExecCtx();
  /** requests go to localhost so the dev Access bypass applies to /api/* */
  const call = async (path: string, init: RequestInit = {}, origin = "http://localhost:8787") => {
    const res = await app.request(`${origin}${path}`, init, env, exec.ctx);
    await exec.flush();
    return res;
  };
  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    app,
    repo,
    env,
    edge,
    integ,
    deps,
    call,
    json,
    setNow: (ms: number) => {
      now = ms;
    },
    /** a fresh app instance (new isolate: empty in-memory state) over the same repo/KV/cache */
    newIsolate: () => {
      app = build();
    },
  };
}

/** Insert a debrid account directly into the repo (default: TorBox "acc1" with room for 10). */
export async function seedAccount(
  repo: MemoryRepo,
  over: Partial<AccountRecord> = {},
): Promise<AccountRecord> {
  const rec: AccountRecord = {
    id: "acc1",
    name: "TorBox",
    provider: "torbox",
    apiKeyEnc: await encryptSecret(API_KEY, TEST_ENCRYPTION_KEY),
    keyHint: API_KEY.slice(-4),
    createdAt: new Date(T0).toISOString(),
    maxAddons: 10,
    ownerUserId: BOOTSTRAP_USER_ID,
    ...over,
  };
  await repo.insertAccount(rec);
  return rec;
}

/** Insert an addon directly into the repo (creating account "acc1" when missing). */
export async function seedAddon(
  repo: MemoryRepo,
  over: Partial<AddonRecord> = {},
): Promise<AddonRecord> {
  if (!repo.accounts.has("acc1")) await seedAccount(repo);
  const rec: AddonRecord = {
    id: "0f8fad5b-d9cb-469f-a165-70867728950e",
    token: "tok_abcdefghijklmnopqrstuvwxyz0123456789ABCDE",
    name: "FlareStream",
    recipient: "Alice",
    note: "",
    enabled: true,
    debridAccountId: "acc1",
    templateId: null,
    filters: DEFAULT_FILTERS,
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0).toISOString(),
    lastSeenAt: null,
    ownerUserId: BOOTSTRAP_USER_ID,
    ...over,
  };
  if (!(await repo.insertAddon(rec))) throw new Error(`seed: ${rec.debridAccountId} is full`);
  return rec;
}
