/** Test helpers for the lists and misc providers: a BrowseCtx over a routed fake fetch. */
import { vi } from "vite-plus/test";
import { resolveBrowse, type BrowseSettings } from "@shared/browse.ts";
import { MemoryEdgeCache } from "../../routes/test-fakes.ts";
import type { BrowseCtx, BrowseKeys } from "../types.ts";

export const NOW = Date.parse("2026-12-10T20:00:00Z");

export type Route = (url: URL) => unknown;

/** A fetch that answers JSON from `route` (undefined → 404) and records every URL. */
export function routedFetch(route: Route) {
  const urls: URL[] = [];
  const fn = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    urls.push(url);
    const body = route(url);
    if (body === undefined) return new Response("{}", { status: 404 });
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  return { fn, urls };
}

export function testCtx(
  route: Route,
  opts: { keys?: BrowseKeys; settings?: BrowseSettings; edge?: MemoryEdgeCache | null } = {},
) {
  const f = routedFetch(route);
  const edge = opts.edge === undefined ? new MemoryEdgeCache(() => NOW) : opts.edge;
  const ctx: BrowseCtx = {
    keys: opts.keys ?? {},
    settings: resolveBrowse(opts.settings),
    kv: {} as KVNamespace,
    edge,
    origin: "https://stream.example.com",
    manifestUrl: "https://stream.example.com/u/token/manifest.json",
    fetch: f.fn,
    signal: new AbortController().signal,
    now: NOW,
    background: () => undefined,
  };
  return { ctx, urls: f.urls, fetch: f.fn, edge };
}
