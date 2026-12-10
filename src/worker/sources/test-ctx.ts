/**
 * Test-only: a SourceContext over the (mocked) global fetch and an in-memory KV.
 */
import type { MediaMeta, MediaRequest, SourceContext, SourceSpec } from "../core/types.ts";
import { memoryKv } from "./fetch-mock.ts";
import { createConnectionPool, pooledCache } from "./pool.ts";

export function testSourceCtx(over: Partial<SourceContext> = {}) {
  const kv = memoryKv();
  // resolve global fetch per call, so a stub installed after this helper still applies
  const pool = createConnectionPool(5, (input, init) => fetch(input, init));
  const ctx: SourceContext = {
    fetch: pool.fetch,
    cache: pooledCache(kv, pool),
    debrid: null,
    learned: null,
    now: () => Date.parse("2026-12-10T12:00:00Z"),
    ...over,
  };
  return { ctx, kv };
}

export function spec(over: Partial<SourceSpec> & Pick<SourceSpec, "kind">): SourceSpec {
  return { id: "src1", name: "Test", config: {}, secret: null, ...over };
}

export const MOVIE_META: MediaMeta = {
  type: "movie",
  imdbId: "tt0111161",
  tmdbId: 278,
  title: "The Shawshank Redemption",
  aliases: [],
  year: 1994,
};
export const MOVIE_REQ: MediaRequest = {
  type: "movie",
  rawId: "tt0111161",
  imdbId: "tt0111161",
  tmdbId: null,
  season: null,
  episode: null,
};
export const SERIES_META: MediaMeta = {
  type: "series",
  imdbId: "tt0903747",
  tmdbId: 1396,
  tvdbId: 81189,
  title: "Breaking Bad",
  aliases: ["Breaking Bad: Remastered"],
  year: 2008,
};
export const SERIES_REQ: MediaRequest = {
  type: "series",
  rawId: "tt0903747:1:2",
  imdbId: "tt0903747",
  tmdbId: null,
  tvdbId: null,
  season: 1,
  episode: 2,
};
