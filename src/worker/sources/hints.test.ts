import { describe, expect, it, vi } from "vite-plus/test";
import type { SourceKind } from "@shared/sources.ts";
import { resolveRankHints, type RankHintProvider } from "./hints.ts";
import type { LoadedSource } from "./load.ts";
import { SERIES_META, SERIES_REQ, spec, testSourceCtx } from "./test-ctx.ts";

const loaded = (id: string, kind: SourceKind): LoadedSource => ({
  spec: spec({ id, kind, name: id }),
  label: `${kind}:${id}`,
  timeoutMs: 1000,
  create: () => ({ id, search: async () => [] }),
});

describe("resolveRankHints", () => {
  it("asks only kinds with a provider, merges their groups and caches per title", async () => {
    const provider = vi.fn<RankHintProvider>(async () => ({
      preferGroups: { best: ["A"], alternatives: ["B", "a"] },
    }));
    const { ctx, kv } = testSourceCtx();
    const run = (req = SERIES_REQ) =>
      resolveRankHints({
        sources: [loaded("t", "torznab"), loaded("s", "stremio-addon")],
        ctx,
        meta: SERIES_META,
        req,
        providers: { "stremio-addon": provider },
      });
    expect(await run()).toEqual({ preferGroups: { best: ["A"], alternatives: ["B"] } });
    expect(await run({ ...SERIES_REQ, episode: 3, rawId: "tt0903747:1:3" })).toEqual({
      preferGroups: { best: ["A"], alternatives: ["B"] },
    });
    expect(provider).toHaveBeenCalledTimes(1);
    expect([...kv.store.keys()]).toEqual(["src:hints:s:imdb:tt0903747:s1"]);
  });

  it("caches anime seasons / cours of one title apart", async () => {
    const provider = vi.fn<RankHintProvider>(async () => null);
    const { ctx, kv } = testSourceCtx();
    const run = (season: number, anilistId: number | null) =>
      resolveRankHints({
        sources: [loaded("s", "seadex")],
        ctx,
        meta: { ...SERIES_META, anilistId },
        req: { ...SERIES_REQ, season },
        providers: { seadex: provider },
      });
    await run(1, null);
    await run(2, null);
    await run(2, 99);
    expect(provider).toHaveBeenCalledTimes(3);
    expect([...kv.store.keys()]).toEqual([
      "src:hints:s:imdb:tt0903747:s1",
      "src:hints:s:imdb:tt0903747:s2",
      "src:hints:s:imdb:tt0903747:al99",
    ]);
  });

  it("gives no hint (and caches nothing) when a provider fails or is too slow", async () => {
    const { ctx, kv } = testSourceCtx();
    let aborted = false;
    const out = await resolveRankHints({
      sources: [loaded("x", "torznab"), loaded("y", "stremio-addon")],
      ctx,
      meta: SERIES_META,
      req: SERIES_REQ,
      providers: {
        torznab: async () => Promise.reject(new Error("down")),
        "stremio-addon": (_s, _c, _m, _r, signal) => {
          signal.addEventListener("abort", () => (aborted = true));
          return new Promise(() => {});
        },
      },
      timeoutMs: 20,
    });
    expect(out).toEqual({});
    expect(aborted).toBe(true);
    expect(kv.store.size).toBe(0);
    expect(
      await resolveRankHints({ sources: [], ctx, meta: SERIES_META, req: SERIES_REQ }),
    ).toEqual({});
  });
});
