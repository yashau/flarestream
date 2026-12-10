import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { AppEnv } from "../lib/env.ts";
import { runWarmup, type WarmItem, type Warmup } from "../warmup.ts";
import type { WarmupReport } from "./admin-warmup.ts";
import { harness } from "./test-fakes.ts";

const DATASET = { "1": { tvdb_id: 72025, tvdb_season: 1, tvdb_epoffset: 0, mal_id: 290 } };

afterEach(() => {
  vi.unstubAllGlobals();
});

async function warm(h: ReturnType<typeof harness>) {
  const res = await h.call("/api/warmup", { method: "POST" });
  return { res, body: (await res.json()) as WarmupReport };
}

describe("POST /api/warmup", () => {
  it("builds the anime id index for this deploy and reports it; a second call finds it fresh", async () => {
    const fetch = vi.fn(async () => Response.json(DATASET));
    vi.stubGlobal("fetch", fetch);
    const h = harness({ deps: { warmup: runWarmup }, env: { CF_VERSION_METADATA: { id: "v7" } } });
    const first = await warm(h);
    expect(first.res.status).toBe(200);
    expect(first.res.headers.get("cache-control")).toBe("no-store");
    expect(first.body).toMatchObject({
      version: "v7",
      status: "done",
      items: [{ name: "anime-ids", status: "built" }],
    });
    expect(typeof first.body.items[0]?.ms).toBe("number");
    const second = await warm(h);
    expect(second.body).toMatchObject({
      status: "done",
      items: [{ name: "anime-ids", status: "fresh" }],
    });
    // the first request's background warm-up, the endpoint twice: one download
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(
      [...h.env.kv.store.keys()].some((k) => k.startsWith("deploy:v7:src:anime:ids:v1:b")),
    ).toBe(true);
  });

  it('answers "started" when the warm-up outlasts the wait, and lets it finish', async () => {
    let finished = false;
    const warmup: Warmup = async () => {
      await new Promise((r) => setTimeout(r, 50));
      finished = true;
      return [{ name: "anime-ids", status: "built", ms: 50 }];
    };
    const h = harness({ deps: { warmup }, warmupWaitMs: 5 });
    const { body } = await warm(h);
    expect(body).toMatchObject({ status: "started", items: [] });
    // the harness waited for the background work (waitUntil) before returning
    expect(finished).toBe(true);
  });

  it("with nothing to warm, is done at once", async () => {
    const { body } = await warm(harness());
    expect(body).toMatchObject({ version: "dev", status: "done", items: [] });
  });
});

describe("first request of a deploy version", () => {
  it("warms in the background once per isolate, with the deploy-scoped env", async () => {
    const seen: AppEnv[] = [];
    const warmup = vi.fn(async (env: AppEnv): Promise<WarmItem[]> => {
      seen.push(env);
      return [];
    });
    const h = harness({ deps: { warmup } });
    await h.call("/api/health");
    await h.call("/u/no-such-token/manifest.json");
    expect(warmup).toHaveBeenCalledTimes(1);
    // the env the routes see: CACHE scoped to the deploy, not the raw namespace
    expect(seen[0]?.CACHE).not.toBe(h.env.CACHE);
    h.newIsolate();
    await h.call("/api/health");
    expect(warmup).toHaveBeenCalledTimes(2);
  });

  it("a failing warm-up never fails the request", async () => {
    const warmup = vi.fn(async (): Promise<WarmItem[]> => {
      throw new Error("boom");
    });
    const h = harness({ deps: { warmup } });
    const res = await h.call("/api/health");
    expect(res.status).toBe(200);
    expect(warmup).toHaveBeenCalledTimes(1);
  });
});
