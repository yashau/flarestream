/**
 * The debrid provider contract: every registered module (registry.ts) and its descriptor
 * (src/shared/debrid-providers.ts) are checked here, so a new service is held to it by
 * being registered. Plus a guard: provider ids appear as string literals only in the
 * provider modules and the registry; everything else goes through them.
 * node:fs is imported dynamically because the Worker tsconfig has no Node types.
 */
import {
  DEBRID_PROVIDER_INFO,
  DEBRID_PROVIDERS,
  type DebridProviderId,
} from "@shared/debrid-providers.ts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { BadData, type ProbeCtx } from "../diagnostics/probe.ts";
import { diagnosedHosts } from "../diagnostics/index.ts";
import { json, mockFetch } from "../sources/fetch-mock.ts";
import { DEBRID_MODULES, debridModule } from "./registry.ts";

const fsModule = "node:fs";
const { readdirSync, readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
  readdirSync: (dir: string, opts: { recursive: true }) => string[];
  readFileSync: (file: string, enc: "utf8") => string;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

const KEY = "contract-secret-key-0001";
const HASH = "a".repeat(40);
const deps = { selectFile: () => null };
const target = { infoHash: HASH, type: "movie" as const, season: null, episode: null };

/** a ProbeCtx whose every answer is `body` */
function probeCtx(body: unknown): ProbeCtx {
  return {
    json: <T>() => Promise.resolve(body as T),
    text: () => Promise.resolve(JSON.stringify(body)),
    fetch: () => Promise.reject(new Error("no network in tests")),
    signal: new AbortController().signal,
  };
}

describe("debrid registry", () => {
  it("has exactly one module per provider id, under its own id", () => {
    expect(Object.keys(DEBRID_MODULES).sort()).toEqual([...DEBRID_PROVIDERS].sort());
    for (const id of DEBRID_PROVIDERS) {
      expect(debridModule(id).descriptor).toBe(DEBRID_PROVIDER_INFO[id]);
      expect(DEBRID_PROVIDER_INFO[id].id).toBe(id);
    }
  });

  it("gives every service a unique name, label code and learned column", () => {
    const all = Object.values(DEBRID_MODULES);
    const unique = (xs: unknown[]) => new Set(xs).size === xs.length;
    expect(unique(all.map((m) => m.descriptor.name))).toBe(true);
    expect(unique(all.map((m) => m.descriptor.short))).toBe(true);
    const columns = all.map((m) => m.learnedCachedColumn).filter((c) => c !== null);
    expect(unique(columns)).toBe(true);
  });
});

describe.each(DEBRID_PROVIDERS.map((id) => [id]))("debrid module %s", (id: DebridProviderId) => {
  const mod = debridModule(id);
  const d = mod.descriptor;
  const caps = d.capabilities;

  it("describes itself for the UI", () => {
    expect(d.name.trim()).not.toBe("");
    expect(d.short).toMatch(/^[A-Z]{2,3}$/);
    expect(d.summary.trim()).not.toBe("");
    expect(d.key.help.trim()).not.toBe("");
    expect(new URL(d.key.url).protocol).toBe("https:");
    if (d.maxAddons) {
      expect(Number.isInteger(d.maxAddons.fixed) && d.maxAddons.fixed >= 1).toBe(true);
      expect(d.maxAddons.reason.trim()).not.toBe("");
      expect(d.maxAddons.note.trim()).not.toBe("");
    }
  });

  it("has capabilities that agree with what the module implements", () => {
    expect(caps.cacheCheck).toBe(caps.cacheCheckBatch !== null);
    if (caps.cacheCheckBatch !== null) {
      expect(Number.isInteger(caps.cacheCheckBatch) && caps.cacheCheckBatch > 0).toBe(true);
    }
    if (caps.uncachedDownloads) expect(caps.addMagnet).toBe(true);
    expect(typeof mod.fetchLibrary === "function").toBe(caps.libraryListing);
    expect(typeof mod.libraryAdmin === "function").toBe(caps.libraryCleanup);
    if (mod.libraryFiles) expect(caps.libraryListing).toBe(true);
  });

  it("has a health check covering its hosts", () => {
    expect(mod.health.hosts.length).toBeGreaterThan(0);
    const diagnosed = diagnosedHosts();
    for (const host of mod.health.hosts) {
      expect(host).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
      expect(diagnosed.has(host)).toBe(true);
    }
  });

  it("health check rejects an answer that is not an account", async () => {
    await expect(mod.health.check(probeCtx({}), KEY)).rejects.toBeInstanceOf(BadData);
  });

  it("creates a client under its own id", () => {
    const client = mod.create(KEY, deps);
    expect(client.id).toBe(id);
    expect(typeof client.checkAvailability).toBe("function");
    expect(typeof client.resolve).toBe("function");
    expect(typeof client.test).toBe("function");
  });

  it("reads any error body without throwing", () => {
    for (const body of [null, "text", {}, { error: "x" }, 42]) {
      const r = mod.readError(body);
      expect(r).toHaveProperty("text");
      expect(r).toHaveProperty("providerCode");
    }
  });

  it("answers every hash it is asked about, unknown without a cache check", async () => {
    const calls = mockFetch(() => json({}, 401));
    const out = await mod
      .create(KEY, deps)
      .checkAvailability([HASH])
      .catch(() => null);
    if (!caps.cacheCheck) {
      expect(out?.get(HASH)).toEqual({ cached: null });
      expect(calls).toHaveLength(0);
    } else if (out) {
      expect(out.has(HASH)).toBe(true);
    }
  });

  it("turns a rejected key into results, never a throw, and never shows the key", async () => {
    mockFetch(() => json({}, 401));
    const client = mod.create(KEY, deps);
    const resolved = await client.resolve(target);
    expect(resolved.status).toBe("error");
    if (resolved.status === "error") {
      expect(resolved.code).toBe("auth");
      expect(resolved.message).not.toContain(KEY);
    }
    const tested = await client.test();
    expect(tested.ok).toBe(false);
    expect(tested.detail).not.toContain(KEY);
  });

  it("refuses an invalid info hash without a request", async () => {
    const calls = mockFetch(() => json({}, 500));
    const resolved = await mod.create(KEY, deps).resolve({ ...target, infoHash: "nope" });
    expect(resolved.status).toBe("error");
    expect(calls).toHaveLength(0);
  });
});

// ---------- guard: provider ids only in the provider modules ----------

const ROOTS = ["src/worker", "src/web", "src/shared"];
/** files that may name provider ids: the descriptors, the registry, the provider modules */
const ALLOWED = new Set(["src/shared/debrid-providers.ts", "src/worker/debrid/registry.ts"]);
/** a provider's own module files: src/worker/debrid/<id>.ts, <id>-api.ts, <id>-library.ts … */
const isProviderModule = (file: string) =>
  DEBRID_PROVIDERS.some((id) => new RegExp(`^src/worker/debrid/${id}(-[a-z-]+)?\\.ts$`).test(file));
/** tests and test-only helpers set up accounts of a given service */
const isTestCode = (file: string) =>
  /\.test\.tsx?$/.test(file) || file === "src/worker/routes/test-fakes.ts";

function idLiterals(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const literal = new RegExp(`["'\`](${DEBRID_PROVIDERS.join("|")})["'\`]`, "g");
  for (const root of ROOTS) {
    for (const rel of readdirSync(root, { recursive: true })) {
      const file = `${root}/${rel.replaceAll("\\", "/")}`;
      if (!/\.tsx?$/.test(file)) continue;
      const found = [...readFileSync(file, "utf8").matchAll(literal)].map((m) => m[1] ?? "");
      if (found.length > 0) out.set(file, found);
    }
  }
  return out;
}

describe("provider id literals", () => {
  const found = idLiterals();

  it("finds them (the scan itself works)", () => {
    expect(found.has("src/shared/debrid-providers.ts")).toBe(true);
    expect([...found.keys()].some(isProviderModule)).toBe(true);
  });

  it("appear only in the descriptors, the registry and the provider modules", () => {
    const offenders = [...found.keys()].filter(
      (f) => !ALLOWED.has(f) && !isProviderModule(f) && !isTestCode(f),
    );
    expect(offenders).toEqual([]);
  });
});
