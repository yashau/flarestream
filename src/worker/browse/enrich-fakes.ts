/** Test helpers for the enrichers: a BrowseCtx over a memory KV and a routed fake fetch. */
import { resolveBrowse, type BrowseSettings } from "@shared/browse.ts";
import { MemoryKv, T0, TEST_ORIGIN } from "../routes/test-fakes.ts";
import { resetEnrichMemory } from "./enrich.ts";
import { resetMdblistPause } from "./ratings/mdblist.ts";
import type { BrowseCtx, BrowseKeys } from "./types.ts";

export type Route = (url: URL) => Response | Promise<Response>;

export function json(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  return new Response(JSON.stringify(body), { ...init, headers });
}

export interface FakeCtx {
  ctx: BrowseCtx;
  kv: MemoryKv;
  /** every fetched URL, in order */
  calls: string[];
  /** waits for background work (cache writes, late lookups) */
  flush(): Promise<void>;
}

/** routes: URL prefix → handler; anything else is a 404. */
export function fakeCtx(
  opts: {
    keys?: BrowseKeys;
    settings?: BrowseSettings;
    routes?: Record<string, Route>;
    kv?: MemoryKv;
    now?: number;
  } = {},
): FakeCtx {
  const kv = opts.kv ?? new MemoryKv();
  const calls: string[] = [];
  const pending: Promise<unknown>[] = [];
  const fetchFake = async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push(url);
    for (const [prefix, route] of Object.entries(opts.routes ?? {})) {
      if (url.startsWith(prefix)) return route(new URL(url));
    }
    return new Response("not found", { status: 404 });
  };
  const ctx: BrowseCtx = {
    keys: opts.keys ?? {},
    settings: resolveBrowse(opts.settings),
    kv: kv as unknown as KVNamespace,
    edge: null,
    origin: TEST_ORIGIN,
    manifestUrl: `${TEST_ORIGIN}/u/token/manifest.json`,
    fetch: fetchFake as typeof fetch,
    signal: new AbortController().signal,
    now: opts.now ?? T0,
    background: (work) => {
      pending.push(work().catch(() => undefined));
    },
  };
  const flush = async () => {
    while (pending.length > 0) await Promise.all(pending.splice(0));
  };
  return { ctx, kv, calls, flush };
}

/** A fresh isolate: no memory, no in-flight lookups, no quota pause. */
export function freshIsolate(): void {
  resetEnrichMemory();
  resetMdblistPause();
}
