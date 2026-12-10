import { describe, expect, it } from "vite-plus/test";
import type { SourceProvider, SourceResult } from "../core/types.ts";
import type { LoadedSource } from "./load.ts";
import { runSources, sourceSummary } from "./run.ts";
import { MOVIE_META, MOVIE_REQ, spec, testSourceCtx } from "./test-ctx.ts";

const H = (c: string) => c.repeat(40);
const res = (hash: string, title: string, seeders: number | null = null): SourceResult => ({
  infoHash: hash,
  title,
  sizeBytes: null,
  seeders,
  origin: "idx",
  magnet: null,
  downloadUrl: null,
});

function source(id: string, search: SourceProvider["search"], timeoutMs = 1000): LoadedSource {
  return {
    spec: spec({ id, kind: "torznab", name: id }),
    label: `torznab:${id}`,
    timeoutMs,
    create: () => ({ id, search }),
  };
}

describe("runSources", () => {
  it("runs sources in parallel, merges by hash and counts per source", async () => {
    let running = 0;
    let peak = 0;
    const slow = (results: SourceResult[]) => async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 10));
      running--;
      return results;
    };
    const out = await runSources({
      sources: [
        source("a", slow([res(H("a"), "X.1080p", 3), res(H("b"), "Y")])),
        source("b", slow([res(H("a"), "X", 9)])),
      ],
      ctx: testSourceCtx().ctx,
      meta: MOVIE_META,
      req: MOVIE_REQ,
      budgetMs: 1000,
      score: (t) => t.length,
    });
    expect(peak).toBe(2);
    expect(out.results.map((r) => [r.infoHash, r.title, r.seeders, r.origins])).toEqual([
      [H("a"), "X.1080p", 9, ["a", "b"]],
      [H("b"), "Y", null, ["a"]],
    ]);
    expect(out.runs.map((r) => [r.id, r.count, r.error])).toEqual([
      ["a", 2, null],
      ["b", 1, null],
    ]);
  });

  it("isolates failures, factory errors and sources that ignore their deadline", async () => {
    let aborted = false;
    const out = await runSources({
      sources: [
        source("ok", async () => [res(H("c"), "Z")]),
        source("boom", async () => Promise.reject(new Error("HTTP 500"))),
        {
          ...source("bad", async () => []),
          create: () => {
            throw new Error("invalid settings");
          },
        },
        source(
          "hang",
          (_m, _r, signal) => {
            signal.addEventListener("abort", () => (aborted = true));
            return new Promise<SourceResult[]>(() => {});
          },
          20,
        ),
      ],
      ctx: testSourceCtx().ctx,
      meta: MOVIE_META,
      req: MOVIE_REQ,
      budgetMs: 5000,
      score: () => 0,
    });
    expect(out.results).toHaveLength(1);
    expect(out.runs.map((r) => r.error)).toEqual([
      null,
      "HTTP 500",
      "invalid settings",
      "no answer within 20 ms",
    ]);
    expect(aborted).toBe(true);
    expect(sourceSummary(out.runs)).toBe(
      "torznab:ok 1, torznab:boom failed, torznab:bad failed, torznab:hang failed",
    );
  });

  it("caps each source at the overall budget", async () => {
    const out = await runSources({
      sources: [source("slow", () => new Promise<SourceResult[]>(() => {}), 10_000)],
      ctx: testSourceCtx().ctx,
      meta: MOVIE_META,
      req: MOVIE_REQ,
      budgetMs: 15,
      score: () => 0,
    });
    expect(out.runs[0]?.error).toBe("no answer within 15 ms");
  });
});
