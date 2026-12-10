/** Test helpers for the TMDB browse providers (fake fetch, contexts, queries). */
import { vi } from "vite-plus/test";
import {
  findCatalog,
  type BrowseSettings,
  type BrowseType,
  resolveBrowse,
} from "@shared/browse.ts";
import type { BrowseCtx, CatalogExtraValues, CatalogQuery } from "../types.ts";

export const NOW = Date.parse("2026-12-10T12:00:00.000Z");

/** A route's answer, or one per TMDB page (`page` query param, 1 when absent). */
export class Paged {
  readonly pages: (page: number) => unknown;
  constructor(pages: (page: number) => unknown) {
    this.pages = pages;
  }
}

/** A fetch that answers each TMDB path from `routes` (404 for anything else) and records URLs. */
export function tmdbFetch(routes: Record<string, unknown>) {
  const urls: URL[] = [];
  const f = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(typeof input === "string" ? input : "http://invalid/");
    urls.push(url);
    const path = url.pathname.replace(/^\/3/, "");
    if (!Object.hasOwn(routes, path)) return new Response("{}", { status: 404 });
    const route = routes[path];
    const body =
      route instanceof Paged ? route.pages(Number(url.searchParams.get("page") ?? 1)) : route;
    return new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json" },
    });
  });
  return { f, urls };
}

export function ctxWith(
  f: typeof fetch,
  settings: BrowseSettings = {},
  key: string | null = "tmdb-v3-key",
): BrowseCtx {
  return {
    keys: key ? { tmdb: key } : {},
    settings: { ...resolveBrowse(settings), catalogs: {} },
    kv: {} as KVNamespace,
    edge: null,
    origin: "https://stream.example.com",
    manifestUrl: "https://stream.example.com/u/tok/manifest.json",
    fetch: f,
    signal: new AbortController().signal,
    now: NOW,
    background: () => {},
  };
}

export function query(
  type: BrowseType,
  id: string,
  extra: Partial<CatalogExtraValues> = {},
): CatalogQuery {
  const def = findCatalog(type, id);
  if (!def) throw new Error(`no catalog ${type}/${id}`);
  return { def, extra: { genre: null, search: null, skip: 0, ...extra } };
}

/** The query string of a recorded URL without the key, as an object. */
export const paramsOf = (url: URL | undefined) => {
  const out = Object.fromEntries(url?.searchParams ?? []);
  delete out.api_key;
  return out;
};
