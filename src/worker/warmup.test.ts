import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { ANIME_IDS_PREFIX } from "./anime/ids.ts";
import { deployScoped } from "./lib/deploy-cache.ts";
import { makeEnv } from "./routes/test-fakes.ts";
import { SOURCE_CACHE_PREFIX } from "./sources/pool.ts";
import { createWarmup, runWarmup, WARM_TASKS } from "./warmup.ts";

const DATASET = {
  "69": { tvdb_id: 81797, tvdb_season: -1, tvdb_epoffset: 0, imdb_id: "tt0388629", mal_id: 21 },
};

/** the anime id dataset download, counted (no real network) */
function stubDataset() {
  const fetch = vi.fn(async () => Response.json(DATASET));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createWarmup", () => {
  it("runs every task and reports its status and time; a failure is reported, redacted", async () => {
    let clock = 1000;
    const warmup = createWarmup(
      [
        {
          name: "slow",
          run: async () => {
            clock += 40;
            return "built";
          },
        },
        {
          name: "broken",
          run: async () => {
            throw new Error("401 for api_key tmdb-secret");
          },
        },
      ],
      () => clock,
    );
    const items = await warmup(makeEnv());
    expect(items).toEqual([
      { name: "slow", status: "built", ms: 40 },
      { name: "broken", status: "failed", ms: 0, error: "401 for api_key ***" },
    ]);
  });

  it("warms the anime id index", () => {
    expect(WARM_TASKS.map((t) => t.name)).toEqual(["anime-ids"]);
  });
});

describe("runWarmup", () => {
  it("builds the anime id index under the deploy's keys once; again it is fresh", async () => {
    const fetch = stubDataset();
    const raw = makeEnv({ CF_VERSION_METADATA: { id: "v2" } });
    const env = deployScoped(raw);
    expect(await runWarmup(env)).toMatchObject([{ name: "anime-ids", status: "built" }]);
    const built = `deploy:v2:${SOURCE_CACHE_PREFIX}${ANIME_IDS_PREFIX}built`;
    expect(raw.kv.store.has(built)).toBe(true);
    expect(await runWarmup(env)).toMatchObject([{ name: "anime-ids", status: "fresh" }]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("a new deploy version starts cold and is built again", async () => {
    const fetch = stubDataset();
    const kv = makeEnv().CACHE;
    const at = (id: string) => deployScoped(makeEnv({ CACHE: kv, CF_VERSION_METADATA: { id } }));
    expect((await runWarmup(at("v1")))[0]?.status).toBe("built");
    expect((await runWarmup(at("v2")))[0]?.status).toBe("built");
    expect((await runWarmup(at("v2")))[0]?.status).toBe("fresh");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
