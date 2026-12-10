import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { SourceContext, SourceResult } from "../core/types.ts";
import { memoryKv } from "./fetch-mock.ts";
import type { LoadedSource } from "./load.ts";
import { createConnectionPool, pooledCache } from "./pool.ts";
import { runSources } from "./run.ts";
import { STALL_PAUSE_S } from "./stall.ts";
import { MOVIE_META, MOVIE_REQ, spec } from "./test-ctx.ts";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-10T12:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

const LIMIT_MS = 8000;

/** a site that accepts the request and never answers (until the request is aborted) */
function silentSite() {
  const sent: string[] = [];
  const base: typeof fetch = (input, init) => {
    const url = typeof input === "string" || input instanceof URL ? input : input.url;
    sent.push(new URL(url).host);
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    });
  };
  return { base, sent };
}

/** a source that asks its own host once through the search's pool */
function source(
  id: string,
  kind: "torznab" | "debrid-library" = "torznab",
  timeoutMs = LIMIT_MS,
): LoadedSource {
  return {
    spec: spec({ id, kind, name: id }),
    label: `${kind}:${id}`,
    timeoutMs,
    create: (ctx: SourceContext) => ({
      id,
      search: async (_m, _r, signal): Promise<SourceResult[]> => {
        await ctx.fetch(`https://${id}.example/search`, { signal });
        return [];
      },
    }),
  };
}

function setup(limit: number) {
  const site = silentSite();
  const pool = createConnectionPool(limit, site.base);
  const kv = memoryKv();
  const ctx: SourceContext = {
    fetch: pool.fetch,
    cache: pooledCache(kv, pool),
    debrid: null,
    learned: null,
    now: () => Date.now(),
  };
  const search = async (sources: LoadedSource[]) => {
    const out = runSources({
      sources,
      ctx,
      meta: MOVIE_META,
      req: MOVIE_REQ,
      budgetMs: 9000,
      score: () => 0,
      pool,
    });
    await vi.advanceTimersByTimeAsync(LIMIT_MS);
    return out;
  };
  return { site, search };
}

describe("runSources: a site that sends nothing", () => {
  it("is paused after one stalled search, then skipped without a request until the pause ends", async () => {
    const { site, search } = setup(5);
    const first = await search([source("down")]);
    expect(first.runs[0]?.error).toBe(
      `no answer within ${LIMIT_MS} ms (its site sent nothing; paused for ${STALL_PAUSE_S} s)`,
    );
    expect(site.sent).toEqual(["down.example"]);

    const second = await search([source("down")]);
    expect(second.runs[0]?.error).toMatch(/^down: its site sent nothing lately; paused for \d+ s$/);
    expect(second.runs[0]?.ms).toBe(0);
    expect(site.sent).toEqual(["down.example"]);

    await vi.advanceTimersByTimeAsync(STALL_PAUSE_S * 1000);
    await search([source("down")]);
    expect(site.sent).toEqual(["down.example", "down.example"]);
  });

  it("does not pause a source whose request only waited for a pooled connection", async () => {
    // one connection: "down" holds it past "queued"'s whole limit, so "queued" never sends
    // (and, given up on, is not sent once the connection frees)
    const { site, search } = setup(1);
    const queued = () => source("queued", "torznab", 7000);
    const first = await search([source("down"), queued()]);
    expect(first.runs.map((r) => r.error)).toEqual([
      `no answer within ${LIMIT_MS} ms (its site sent nothing; paused for ${STALL_PAUSE_S} s)`,
      "no answer within 7000 ms",
    ]);
    expect(site.sent).toEqual(["down.example"]);

    // "down" is skipped now, so "queued" gets the connection and is asked again
    const second = await search([source("down"), queued()]);
    expect(second.runs[0]?.error).toMatch(/paused for \d+ s$/);
    expect(site.sent).toEqual(["down.example", "queued.example"]);
  });

  it("never pauses the built-in debrid library", async () => {
    const { site, search } = setup(5);
    await search([source("library", "debrid-library")]);
    const again = await search([source("library", "debrid-library")]);
    expect(again.runs[0]?.error).toBe(`no answer within ${LIMIT_MS} ms`);
    expect(site.sent).toEqual(["library.example", "library.example"]);
  });
});
