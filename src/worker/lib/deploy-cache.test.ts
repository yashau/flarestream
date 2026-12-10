/**
 * Every cache lives for one deploy (deploy-cache.ts). Behaviour of the scoped KV and Cache API,
 * the reviewed list of state keys that survive, and a scan of the Worker's code that fails when
 * a cache could be reached without the deploy version.
 * node:fs is imported dynamically because the Worker tsconfig has no Node types.
 */
import { describe, expect, it } from "vite-plus/test";
import { ANIME_KV_PREFIX, DOWN_KEY } from "../browse/anime/store.ts";
import { PAUSE_KEY } from "../browse/ratings/mdblist.ts";
import { BUDGET_KV_PREFIX } from "../debrid/budget.ts";
import { MemoryEdgeCache } from "../routes/test-fakes.ts";
import { COOLDOWN_CACHE_PREFIX } from "../sources/cooldown.ts";
import { memoryKv } from "../sources/fetch-mock.ts";
import { SOURCE_CACHE_PREFIX } from "../sources/pool.ts";
import {
  DEPLOY_SURVIVING_KV_PREFIXES,
  deployKvKey,
  deployScoped,
  deployScopedEdge,
  deployScopedKv,
} from "./deploy-cache.ts";
import { edgeJson } from "./edge-cache.ts";
import { createKvCache } from "./kv-cache.ts";
import type { AppEnv } from "./env.ts";

const fsModule = "node:fs";
const { readdirSync, readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
  readdirSync: (dir: string, opts: { recursive: true }) => string[];
  readFileSync: (file: string, enc: "utf8") => string;
};

const ORIGIN = "https://stream.example.com";

describe("deploy-scoped KV", () => {
  it("a new deploy misses what the previous one stored; the same deploy hits", async () => {
    const raw = memoryKv();
    const v1 = deployScopedKv(raw, "version-1");
    const v2 = deployScopedKv(raw, "version-2");
    await v1.put("src:knaben:v1:matrix", JSON.stringify({ hit: 1 }));
    expect(await v1.get("src:knaben:v1:matrix", "json")).toEqual({ hit: 1 });
    expect(await v2.get("src:knaben:v1:matrix", "json")).toBeNull();
    expect([...raw.store.keys()]).toEqual(["deploy:version-1:src:knaben:v1:matrix"]);
  });

  it("scopes every cache helper built on it (typed JSON cache, prefixes)", async () => {
    const raw = memoryKv();
    await createKvCache(deployScopedKv(raw, "a"), "meta:v9:").put("tt1", { t: 1 }, 600);
    expect(await createKvCache(deployScopedKv(raw, "a"), "meta:v9:").get("tt1")).toEqual({ t: 1 });
    expect(await createKvCache(deployScopedKv(raw, "b"), "meta:v9:").get("tt1")).toBeNull();
  });

  it("keeps the state keys that protect an outside quota across deploys", async () => {
    const raw = memoryKv();
    const v1 = deployScopedKv(raw, "version-1");
    const v2 = deployScopedKv(raw, "version-2");
    for (const prefix of Object.keys(DEPLOY_SURVIVING_KV_PREFIXES)) {
      await v1.put(`${prefix}x`, JSON.stringify({ until: 1 }));
      expect(await v2.get(`${prefix}x`, "json")).toEqual({ until: 1 });
    }
  });

  it("deletes, lists and bulk-reads within the deploy only", async () => {
    const store = new Map<string, string>();
    const raw = {
      get: async (key: string | string[]) =>
        Array.isArray(key) ? new Map(key.map((k) => [k, store.get(k) ?? null])) : store.get(key),
      put: async (key: string, value: string) => void store.set(key, value),
      delete: async (key: string) => void store.delete(key),
      list: async ({ prefix }: { prefix: string }) => ({
        keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
        list_complete: true,
      }),
    } as unknown as KVNamespace;
    const v1 = deployScopedKv(raw, "1");
    const v2 = deployScopedKv(raw, "2");
    await v1.put("a", "1");
    await v1.put("b", "2");
    await v2.put("a", "other deploy");
    expect((await v1.list({ prefix: "" })).keys.map((k) => k.name)).toEqual(["a", "b"]);
    const bulk = await (v1.get as (k: string[]) => Promise<Map<string, unknown>>)(["a", "b"]);
    expect([...bulk]).toEqual([
      ["a", "1"],
      ["b", "2"],
    ]);
    await v1.delete("a");
    expect(await v1.get("a")).toBeUndefined();
    expect(await v2.get("a")).toBe("other deploy");
  });

  it("returns one wrapper per namespace and version (memos keyed by it keep working)", () => {
    const raw = memoryKv();
    const v1 = deployScopedKv(raw, "1");
    expect(deployScopedKv(raw, "1")).toBe(v1);
    expect(deployScopedKv(raw, "2")).not.toBe(v1);
    expect(deployScopedKv(v1, "2")).toBe(v1);
  });

  it("scopes an env's CACHE by its deployed version, once", async () => {
    const raw = memoryKv();
    const env = { CACHE: raw, CF_VERSION_METADATA: { id: "v-7" } } as unknown as AppEnv;
    const scoped = deployScoped(env);
    expect(deployScoped(scoped)).toBe(scoped);
    await scoped.CACHE.put("k", "1");
    expect([...raw.store.keys()]).toEqual([deployKvKey("v-7", "k")]);
    expect(deployKvKey("v-7", "k")).toBe("deploy:v-7:k");
    // no version metadata (local dev, tests): one fixed version
    const dev = deployScoped({ CACHE: raw } as unknown as AppEnv);
    await dev.CACHE.put("k", "2");
    expect(raw.store.has("deploy:dev:k")).toBe(true);
  });
});

describe("deploy-scoped Cache API", () => {
  it("a new deploy misses the previous deploy's entries", async () => {
    const edge = new MemoryEdgeCache(() => 0);
    const v1 = edgeJson(deployScopedEdge(edge, "version-1"), ORIGIN, "play");
    const v2 = edgeJson(deployScopedEdge(edge, "version-2"), ORIGIN, "play");
    await v1.put("burst", { ok: true }, 60);
    expect(await v1.get("burst")).toEqual({ ok: true });
    expect(await v2.get("burst")).toBeNull();
    const [url] = [...edge.store.keys()];
    expect(url).toMatch(
      /^https:\/\/stream\.example\.com\/u\/_cache\/version-1\/play\/[0-9a-f]{40}$/,
    );
  });

  it("stays null where the Cache API is unavailable", () => {
    expect(deployScopedEdge(null, "1")).toBeNull();
  });
});

describe("state keys kept across deploys", () => {
  it("is exactly this reviewed list, each matching the key its module writes", () => {
    expect(Object.keys(DEPLOY_SURVIVING_KV_PREFIXES).sort()).toEqual(
      [
        BUDGET_KV_PREFIX,
        PAUSE_KEY,
        SOURCE_CACHE_PREFIX + COOLDOWN_CACHE_PREFIX,
        ANIME_KV_PREFIX + DOWN_KEY,
      ].sort(),
    );
    for (const why of Object.values(DEPLOY_SURVIVING_KV_PREFIXES))
      expect(why.length).toBeGreaterThan(20);
  });
});

/** Worker source files (tests and test helpers excluded), path → code without comments. */
function workerSources(): Map<string, string> {
  const root = "src/worker";
  const out = new Map<string, string>();
  for (const rel of readdirSync(root, { recursive: true })) {
    const path = rel.replaceAll("\\", "/");
    if (!path.endsWith(".ts") || /\.test\.ts$|test-|testing|fake|fixtures|mock/.test(path)) {
      continue;
    }
    // code only: comments may name what the code must not use
    const code = readFileSync(`${root}/${path}`, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
    out.set(path, code);
  }
  return out;
}

const filesMatching = (re: RegExp) =>
  [...workerSources()].filter(([, text]) => re.test(text)).map(([path]) => path);

describe("no cache outside the deploy scope (code scan)", () => {
  it("reads the Worker's code", () => {
    expect(workerSources().size).toBeGreaterThan(100);
    expect(workerSources().has("lib/deploy-cache.ts")).toBe(true);
  });

  it("touches the Cache API global only in lib/edge-cache.ts", () => {
    expect(filesMatching(/\bcaches\s*\.\s*(default|open)\b|\bcaches\s*\[/)).toEqual([
      "lib/edge-cache.ts",
    ]);
  });

  it("takes the unscoped Cache API only in app.ts, which scopes it for every route", () => {
    expect(filesMatching(/\bdefaultEdgeCache\s*\(?/).sort()).toEqual([
      "app.ts",
      "lib/edge-cache.ts",
    ]);
    const app = workerSources().get("app.ts") ?? "";
    expect(app).toContain("deployScopedEdge(edgeCache(), deployVersion(env))");
  });

  it("scopes the env where a request or a cron event enters, before any route or job", () => {
    const app = workerSources().get("app.ts") ?? "";
    const scope = app.indexOf("c.env = deployScoped(c.env)");
    expect(scope).toBeGreaterThan(0);
    // registered before every route
    expect(scope).toBeLessThan(app.indexOf("app.route("));
    expect(app.indexOf("app.use(")).toBe(app.indexOf('app.use("*"'));
    const scheduled = workerSources().get("scheduled.ts") ?? "";
    expect(scheduled).toContain("const env = deployScoped(workerEnv);");
    // the entry hands the raw env only to those two
    const entry = workerSources().get("index.ts") ?? "";
    expect(entry.match(/\benv\b/g)?.length).toBe(
      (entry.match(/env: Env/g)?.length ?? 0) +
        (entry.match(/app\.fetch\(request, env, ctx\)/g)?.length ?? 0) +
        (entry.match(/runScheduled\(controller\.cron, env,/g)?.length ?? 0) +
        (entry.match(/env\.DB/g)?.length ?? 0),
    );
  });

  it("has one KV binding, CACHE, the one deployScoped wraps", () => {
    const env = workerSources().get("lib/env.ts") ?? "";
    const appEnv = env.slice(env.indexOf("export interface AppEnv"), env.indexOf("\n}\n"));
    expect([...appEnv.matchAll(/(\w+)\??:\s*KVNamespace\b/g)].map((m) => m[1])).toEqual(["CACHE"]);
  });

  it("builds deploy keys only in lib/deploy-cache.ts", () => {
    expect(filesMatching(/["'`]deploy:/)).toEqual(["lib/deploy-cache.ts"]);
  });
});
