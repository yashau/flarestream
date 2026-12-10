/**
 * Test-only helpers for source factories: a SourceContext whose fetch is a recorded mock,
 * with the global fetch made to fail so a source that bypasses ctx.fetch is caught.
 */
import { vi } from "vite-plus/test";
import type { MediaMeta, MediaRequest, SourceContext, SourceSpec } from "../core/types.ts";
import type { SourceKind } from "@shared/sources.ts";
import { mockFetch, type Handler, type RecordedRequest } from "./fetch-mock.ts";

export function testContext(
  handler: Handler,
  over: Partial<SourceContext> = {},
): { ctx: SourceContext; calls: RecordedRequest[] } {
  const calls = mockFetch(handler);
  const recorded = globalThis.fetch;
  vi.stubGlobal("fetch", () => {
    throw new Error("sources must use ctx.fetch");
  });
  const memory = new Map<string, unknown>();
  const ctx: SourceContext = {
    fetch: recorded,
    cache: {
      get: async <T>(k: string) => (memory.get(k) as T | undefined) ?? null,
      put: async (k, v) => {
        memory.set(k, v);
      },
    },
    debrid: null,
    learned: null,
    now: () => Date.parse("2026-12-10T12:00:00Z"),
    ...over,
  };
  return { ctx, calls };
}

export function spec(
  kind: SourceKind,
  config: Record<string, unknown> = {},
  secret: string | null = null,
): SourceSpec {
  return { id: `test:${kind}`, kind, name: `Test ${kind}`, config, secret };
}

export const movieMeta: MediaMeta = {
  type: "movie",
  imdbId: "tt0133093",
  tmdbId: 603,
  title: "The Matrix",
  aliases: [],
  year: 1999,
};
export const movieReq: MediaRequest = {
  type: "movie",
  rawId: "tt0133093",
  imdbId: "tt0133093",
  tmdbId: null,
  season: null,
  episode: null,
};
export const seriesMeta: MediaMeta = {
  type: "series",
  imdbId: "tt0903747",
  tmdbId: 1396,
  title: "Breaking Bad",
  aliases: [],
  year: 2008,
};
export const seriesReq: MediaRequest = {
  type: "series",
  rawId: "tt0903747:2:3",
  imdbId: "tt0903747",
  tmdbId: null,
  season: 2,
  episode: 3,
};
export const signal = () => new AbortController().signal;
