/**
 * Every cache lives for one deploy (lib/deploy-cache.ts), seen through the whole app: a new
 * deployed version misses the stream pool, Cache API markers and everything else a request
 * stored, while the state keys that protect an outside quota stay.
 */
import { describe, expect, it } from "vite-plus/test";
import { MemoryRepo } from "./db/memory-repo.ts";
import { DEPLOY_SURVIVING_KV_PREFIXES } from "./lib/deploy-cache.ts";
import {
  harness,
  HASH_A,
  indexerSource,
  makeEnv,
  seedAddon,
  TEST_ORIGIN,
} from "./routes/test-fakes.ts";
import { IMPORT_CRON, runScheduled } from "./scheduled.ts";

const O = TEST_ORIGIN;
const IP = { "CF-Connecting-IP": "203.0.113.7" };
const SURVIVING = Object.keys(DEPLOY_SURVIVING_KV_PREFIXES);

function deployed(h: ReturnType<typeof harness>, id: string) {
  h.env.CF_VERSION_METADATA = { id };
  // a deploy runs new isolates: in-memory state starts empty too
  h.newIsolate();
}

describe("a new deploy misses every cache", () => {
  it("searches a title again (stream pool), once per deploy", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const path = `/u/${addon.token}/stream/series/tt0903747:1:2.json`;
    deployed(h, "version-1");
    await h.call(path, {}, O);
    await h.call(path, {}, O);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
    deployed(h, "version-2");
    await h.call(path, {}, O);
    expect(h.integ.search).toHaveBeenCalledTimes(2);
    await h.call(path, {}, O);
    expect(h.integ.search).toHaveBeenCalledTimes(2);
  });

  it("forgets Cache API markers (manifest de-duplication, play bursts)", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const play = `/u/${addon.token}/play/${HASH_A}/Breaking.Bad.S01E02.2160p.WEB-DL?s=1&e=2&f=7`;
    deployed(h, "version-1");
    await h.call(`/u/${addon.token}/manifest.json`, {}, O);
    await h.call(`/u/${addon.token}/manifest.json`, {}, O);
    await h.call(play, { headers: IP }, O);
    await h.call(play, { headers: IP }, O);
    expect(h.repo.events.filter((e) => e.kind === "manifest")).toHaveLength(1);
    expect(h.integ.resolve).toHaveBeenCalledTimes(1);
    deployed(h, "version-2");
    await h.call(`/u/${addon.token}/manifest.json`, {}, O);
    await h.call(play, { headers: IP }, O);
    expect(h.repo.events.filter((e) => e.kind === "manifest")).toHaveLength(2);
    expect(h.integ.resolve).toHaveBeenCalledTimes(2);
  });

  it("stores nothing outside the deploy's scope but the reviewed state keys", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    deployed(h, "version-9");
    const u = `/u/${addon.token}`;
    for (const path of [
      "/manifest.json",
      "/stream/series/tt0903747:1:2.json",
      "/stream/movie/tt0133093.json",
      "/meta/series/tt0903747.json",
      "/catalog/movie/fs-tmdb-popular.json",
      `/play/${HASH_A}/Breaking.Bad.S01E02.2160p.WEB-DL?s=1&e=2&f=7`,
    ]) {
      await h.call(`${u}${path}`, { headers: IP }, O);
    }
    const kvKeys = [...h.env.kv.store.keys()];
    expect(kvKeys.length).toBeGreaterThan(0);
    for (const key of kvKeys) {
      const kept = SURVIVING.some((p) => key.startsWith(p));
      expect(kept || key.startsWith("deploy:version-9:"), key).toBe(true);
    }
    const edgeUrls = [...h.edge.store.keys()];
    expect(edgeUrls.length).toBeGreaterThan(0);
    for (const url of edgeUrls) expect(url).toContain("/u/_cache/version-9/");
  });

  it("scopes the cron jobs' env too", async () => {
    const repo = new MemoryRepo();
    repo.sourceStore.sources.set("s", indexerSource());
    const env = makeEnv({ CF_VERSION_METADATA: { id: "version-3" } });
    await runScheduled(IMPORT_CRON, env, repo, 0, {
      [indexerSource().kind]: async (ctx: { env: { CACHE: KVNamespace } }) => {
        await ctx.env.CACHE.put("import:cursor", "1");
      },
    });
    expect([...env.kv.store.keys()]).toEqual(["deploy:version-3:import:cursor"]);
  });
});
