/**
 * Test helpers for the anime browse module: a BrowseCtx over an in-memory KV and a routed
 * fetch mock (also installed as the global fetch, which the shared anime id index uses).
 * Never imported by Worker code.
 */
import { vi } from "vite-plus/test";
import { resolveBrowse, type BrowseSettings } from "@shared/browse.ts";
import { ANIME_IDS_PREFIX, buildBuckets, type AnimeEntry } from "../../anime/ids.ts";
import { memoryKv } from "../../sources/fetch-mock.ts";
import { SOURCE_CACHE_PREFIX } from "../../sources/pool.ts";
import type { BrowseCtx, BrowseKeys } from "../types.ts";

export const NOW = Date.parse("2026-12-10T12:00:00Z");

export type Route = (url: URL, body: Record<string, unknown> | null) => unknown;

export interface Fake {
  ctx: BrowseCtx;
  kv: ReturnType<typeof memoryKv>;
  calls: { url: URL; body: Record<string, unknown> | null; headers: Headers }[];
  /** background work, run with flush() */
  work: (() => Promise<unknown>)[];
  flush(): Promise<void>;
}

/**
 * `route` answers each request (or a promise of the answer): a value → JSON 200, a Response
 * → as is, undefined → 404, a thrown error → network failure.
 */
export function fakeCtx(
  route: Route,
  opts: { keys?: BrowseKeys; settings?: BrowseSettings; now?: number } = {},
): Fake {
  const kv = memoryKv();
  const calls: Fake["calls"] = [];
  const work: Fake["work"] = [];
  const fetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    const body =
      typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    calls.push({ url, body, headers: new Headers(init?.headers) });
    const out: unknown = await Promise.resolve(route(url, body));
    if (out instanceof Response) return out;
    if (out === undefined) return new Response("{}", { status: 404 });
    return Response.json(out);
  });
  vi.stubGlobal("fetch", fetch);
  const ctx: BrowseCtx = {
    keys: opts.keys ?? {},
    settings: resolveBrowse(opts.settings),
    kv,
    edge: null,
    origin: "https://stream.example.com",
    manifestUrl: "https://stream.example.com/u/token/manifest.json",
    fetch: fetch as unknown as typeof globalThis.fetch,
    signal: new AbortController().signal,
    now: opts.now ?? NOW,
    background: (w) => {
      work.push(w);
    },
  };
  return {
    ctx,
    kv,
    calls,
    work,
    async flush() {
      while (work.length) await work.shift()?.();
    },
  };
}

/** Stores a built anime id index in the fake KV (as the stream path would have). */
export async function seedIndex(kv: KVNamespace, entries: AnimeEntry[]): Promise<void> {
  const buckets = buildBuckets(entries);
  const prefix = SOURCE_CACHE_PREFIX + ANIME_IDS_PREFIX;
  await Promise.all(buckets.map((b, i) => kv.put(`${prefix}b${i}`, JSON.stringify(b))));
  await kv.put(`${prefix}built`, JSON.stringify({ at: NOW }));
}

export const entry = (over: Partial<AnimeEntry>): AnimeEntry => ({
  anidb: 1,
  tvdb: null,
  season: null,
  offset: 0,
  imdb: null,
  tmdbMovie: null,
  tmdbShow: null,
  mal: [],
  anilist: [],
  ...over,
});

export const json429 = () => new Response("{}", { status: 429, headers: { "retry-after": "120" } });

/** A MyAnimeList API list row (`{ node }`) with MyAnimeList id `malId`. */
export const malNode = (malId: number, over: Record<string, unknown> = {}) => ({
  node: {
    id: malId,
    title: `Romaji ${malId}`,
    alternative_titles: { en: `Anime ${malId}`, ja: "", synonyms: [] },
    media_type: "tv",
    start_date: "2026-10-01",
    start_season: { year: 2026, season: "fall" },
    genres: [{ id: 1, name: "Action" }],
    main_picture: { large: `https://img.example/${malId}.jpg` },
    synopsis: "A story.",
    ...over,
  },
});

/** A Kitsu /mappings answer: external id → Kitsu id. */
export const mappings = (pairs: [number, number][], site = "myanimelist/anime") => ({
  data: pairs.map(([ext, kitsu]) => ({
    attributes: { externalSite: site, externalId: String(ext) },
    relationships: { item: { data: { type: "anime", id: String(kitsu) } } },
  })),
});
