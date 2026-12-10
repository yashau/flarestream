import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { DebridFile, PlayTarget } from "../core/types.ts";
import { BadData, type ProbeCtx } from "../diagnostics/probe.ts";
import {
  json,
  memoryKv,
  mockFetch,
  notFound,
  type RecordedRequest,
} from "../sources/fetch-mock.ts";
import { clearBudgetMemory } from "./budget.ts";
import { createPremiumizeProvider, PREMIUMIZE_UNCACHED_ADDS_PER_HOUR } from "./premiumize.ts";
import { readPremiumizeError } from "./premiumize-api.ts";
import { premiumizeModule } from "./premiumize-module.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  clearBudgetMemory();
});

const KEY = "pm-secret-key-000001";
const H = "e".repeat(40);
const H2 = "f".repeat(40);
const NOW = Date.UTC(2026, 11, 11);

const selectFile = vi.fn((files: DebridFile[], t: PlayTarget): DebridFile | null => {
  if (t.episode === null) return files.find((f) => f.name.endsWith(".mkv")) ?? null;
  const tag = `S01E${String(t.episode).padStart(2, "0")}`;
  return files.find((f) => f.name.endsWith(".mkv") && f.name.includes(tag)) ?? null;
});

const movie = (over: Partial<PlayTarget> = {}): PlayTarget => ({
  infoHash: H,
  type: "movie",
  season: null,
  episode: null,
  ...over,
});
const episode = (over: Partial<PlayTarget> = {}): PlayTarget => ({
  infoHash: H,
  type: "series",
  season: 1,
  episode: 2,
  ...over,
});

const ok = (data: Record<string, unknown> = {}) => json({ status: "success", ...data });
const pmError = (code: string, message = "nope") => json({ status: "error", code, message });

function route(handlers: Record<string, (req: RecordedRequest) => Response>) {
  return (req: RecordedRequest) => {
    const h = handlers[`${req.method} ${req.url.pathname}`];
    return h ? h(req) : notFound(req);
  };
}

const form = (req: RecordedRequest) => new URLSearchParams(req.body ?? "");
const checkAnswer = (req: RecordedRequest, cached: (hash: string) => boolean) => {
  const items = form(req).getAll("items[]");
  return ok({ response: items.map((m) => cached(m.slice(20, 60))) });
};

const PACK = [
  { path: "Show.S01/Show.S01E01.mkv", size: 100, link: "https://cdn.example.com/dl/e01.mkv" },
  { path: "Show.S01/Show.S01E02.mkv", size: 110, link: "https://cdn.example.com/dl/e02.mkv" },
  { path: "Show.S01/Sample/sample.mkv", size: 5, link: "https://cdn.example.com/dl/sample.mkv" },
];
const MOVIE = [
  { path: "Movie.2024/Movie.2024.1080p.mkv", size: 4000, link: "https://cdn.example.com/dl/m.mkv" },
  { path: "Movie.2024/Movie.nfo", size: 1, link: "https://cdn.example.com/dl/m.nfo" },
];

const client = (cache?: KVNamespace) =>
  createPremiumizeProvider(KEY, { selectFile, cache, now: () => NOW });

describe("Premiumize availability", () => {
  it("reports cached and uncached hashes from one form POST with the key in the header", async () => {
    const calls = mockFetch(
      route({ "POST /api/cache/check": (r) => checkAnswer(r, (h) => h === H) }),
    );
    const out = await client().checkAvailability([H, H2]);
    expect(out.get(H)).toEqual({ cached: true });
    expect(out.get(H2)).toEqual({ cached: false });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(form(call as RecordedRequest).getAll("items[]")).toEqual([
      `magnet:?xt=urn:btih:${H}`,
      `magnet:?xt=urn:btih:${H2}`,
    ]);
    expect(call?.url.href).not.toContain(KEY);
  });

  it("checks at most 100 hashes per request", async () => {
    const hashes = Array.from({ length: 250 }, (_, i) => i.toString(16).padStart(40, "0"));
    const calls = mockFetch(route({ "POST /api/cache/check": (r) => checkAnswer(r, () => true) }));
    const out = await client().checkAvailability(hashes);
    expect(calls.map((c) => form(c).getAll("items[]").length)).toEqual([100, 100, 50]);
    expect([...out.values()].every((a) => a.cached === true)).toBe(true);
  });

  it("answers invalid hashes as unknown, and asks nothing for none valid", async () => {
    const calls = mockFetch(() => ok({ response: [] }));
    const out = await client().checkAvailability(["nope"]);
    expect(out.get("nope")).toEqual({ cached: null });
    expect(calls).toHaveLength(0);
  });

  it("a failed batch is unknown while the others answer", async () => {
    const hashes = Array.from({ length: 150 }, (_, i) => i.toString(16).padStart(40, "0"));
    let n = 0;
    mockFetch(
      route({
        "POST /api/cache/check": (r) =>
          n++ === 0 ? checkAnswer(r, () => true) : pmError("service_down"),
      }),
    );
    const out = await client().checkAvailability(hashes);
    expect(out.get(hashes[0] ?? "")).toEqual({ cached: true });
    expect(out.get(hashes[149] ?? "")).toEqual({ cached: null });
  });

  it("a rejected key throws instead of answering unknown", async () => {
    mockFetch(() => pmError("authentication_failed", "auth failed"));
    await expect(client().checkAvailability([H])).rejects.toMatchObject({ code: "auth" });
  });
});

describe("Premiumize resolve", () => {
  it("movie: cache check, directdl, the engine's file, link cached", async () => {
    const kv = memoryKv();
    const calls = mockFetch(
      route({
        "POST /api/cache/check": (r) => checkAnswer(r, () => true),
        "POST /api/transfer/directdl": () => ok({ content: MOVIE }),
      }),
    );
    const out = await client(kv).resolve(movie({ title: "Movie 2024" }));
    expect(out).toEqual({
      status: "ok",
      url: "https://cdn.example.com/dl/m.mkv",
      filename: "Movie.2024.1080p.mkv",
    });
    const dl = calls.find((c) => c.url.pathname === "/api/transfer/directdl");
    expect(form(dl as RecordedRequest).get("src")).toContain(`urn:btih:${H}`);
    expect(calls.every((c) => !c.url.href.includes(KEY))).toBe(true);

    const again = await client(kv).resolve(movie());
    expect(again.status).toBe("ok");
    expect(calls).toHaveLength(2);
  });

  it("episode in a season pack: picks the requested episode", async () => {
    mockFetch(
      route({
        "POST /api/cache/check": (r) => checkAnswer(r, () => true),
        "POST /api/transfer/directdl": () => ok({ content: PACK }),
      }),
    );
    const out = await client().resolve(episode());
    expect(out).toMatchObject({ status: "ok", url: "https://cdn.example.com/dl/e02.mkv" });
    const files = selectFile.mock.lastCall?.[0] ?? [];
    expect(files.map((f) => f.name)).toContain("Show.S01/Show.S01E02.mkv");
  });

  it("no playable file: no_file", async () => {
    mockFetch(
      route({
        "POST /api/cache/check": (r) => checkAnswer(r, () => true),
        "POST /api/transfer/directdl": () => ok({ content: PACK }),
      }),
    );
    const out = await client().resolve(episode({ episode: 9 }));
    expect(out).toMatchObject({ status: "error", code: "no_file" });
  });

  it("not cached, cached-only: not_cached and nothing is added", async () => {
    const calls = mockFetch(route({ "POST /api/cache/check": (r) => checkAnswer(r, () => false) }));
    const out = await client().resolve(movie());
    expect(out).toMatchObject({ status: "error", code: "not_cached" });
    expect(calls.map((c) => c.url.pathname)).toEqual(["/api/cache/check"]);
  });

  it("not cached, uncached allowed: starts one transfer, later clicks show its progress", async () => {
    const kv = memoryKv();
    const calls = mockFetch(
      route({
        "POST /api/cache/check": (r) => checkAnswer(r, () => false),
        "POST /api/transfer/create": () => ok({ id: "TR1", name: "Movie" }),
        "GET /api/transfer/list": () =>
          ok({ transfers: [{ id: "TR1", status: "running", progress: 0.42, name: "Movie" }] }),
      }),
    );
    const first = await client(kv).resolve(movie({ allowUncached: true }));
    expect(first).toEqual({ status: "downloading", progress: null, queued: true, added: "TR1" });
    const second = await client(kv).resolve(movie({ allowUncached: true }));
    expect(second).toEqual({ status: "downloading", progress: 42 });
    expect(calls.filter((c) => c.url.pathname === "/api/transfer/create")).toHaveLength(1);
  });

  it("a finished transfer plays through directdl", async () => {
    const kv = memoryKv();
    let created = false;
    mockFetch(
      route({
        "POST /api/cache/check": (r) => checkAnswer(r, () => false),
        "POST /api/transfer/create": () => {
          created = true;
          return ok({ id: 7 });
        },
        "GET /api/transfer/list": () => ok({ transfers: [{ id: "7", status: "finished" }] }),
        "POST /api/transfer/directdl": () => ok({ content: MOVIE }),
      }),
    );
    await client(kv).resolve(movie({ allowUncached: true }));
    expect(created).toBe(true);
    const out = await client(kv).resolve(movie({ allowUncached: true }));
    expect(out).toMatchObject({ status: "ok", url: "https://cdn.example.com/dl/m.mkv" });
  });

  it("a failed transfer is reported as failed", async () => {
    const kv = memoryKv();
    mockFetch(
      route({
        "POST /api/cache/check": (r) => checkAnswer(r, () => false),
        "POST /api/transfer/create": () => ok({ id: "TR9" }),
        "GET /api/transfer/list": () =>
          ok({ transfers: [{ id: "TR9", status: "error", message: "no seeders" }] }),
      }),
    );
    await client(kv).resolve(movie({ allowUncached: true }));
    const out = await client(kv).resolve(movie({ allowUncached: true }));
    expect(out).toMatchObject({ status: "error", code: "failed" });
    if (out.status === "error") expect(out.message).toContain("no seeders");
  });

  it("stops adding when the hourly budget is used up", async () => {
    mockFetch(
      route({
        "POST /api/cache/check": (r) => checkAnswer(r, () => false),
        "POST /api/transfer/create": () => ok({ id: "X" }),
      }),
    );
    const pm = client();
    for (let i = 0; i < PREMIUMIZE_UNCACHED_ADDS_PER_HOUR; i++) {
      const hash = i.toString(16).padStart(40, "a");
      expect((await pm.resolve(movie({ infoHash: hash, allowUncached: true }))).status).toBe(
        "downloading",
      );
    }
    const over = await pm.resolve(movie({ infoHash: H2, allowUncached: true }));
    expect(over).toMatchObject({ status: "error", code: "uncached_limit" });
  });

  it("refuses an invalid info hash without a request", async () => {
    const calls = mockFetch(() => ok());
    const out = await client().resolve(movie({ infoHash: "zz" }));
    expect(out).toMatchObject({ status: "error", code: "failed" });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["authentication_failed", "auth"],
    ["permission_denied", "subscription"],
    ["rate_limit_reached", "rate_limited"],
    ["account_limit_reached", "account_limit"],
    ["not_found", "failed"],
    ["service_down", "network"],
    ["something_new", "provider"],
  ])("maps %s to %s, never showing the key", async (code, expected) => {
    mockFetch(() => pmError(code, `refused for ${KEY}`));
    const out = await client().resolve(movie());
    expect(out).toMatchObject({ status: "error", code: expected });
    if (out.status === "error") expect(out.message).not.toContain(KEY);
  });

  it("an HTTP 500 envelope is a provider error", async () => {
    mockFetch(() => json({ status: "error", code: "unknown_error", message: "boom" }, 500));
    const out = await createPremiumizeProvider(KEY, { selectFile }).resolve(movie());
    expect(out.status).toBe("error");
  });
});

describe("Premiumize account", () => {
  it("test(): premium with its expiry", async () => {
    mockFetch(
      route({
        "GET /api/account/info": () =>
          ok({ customer_id: 123, premium_until: NOW / 1000 + 30 * 86_400 }),
      }),
    );
    expect(await client().test()).toEqual({ ok: true, detail: "premium, expires 2027-01-10" });
  });

  it("test(): a free account is not enough", async () => {
    mockFetch(
      route({ "GET /api/account/info": () => ok({ customer_id: 1, premium_until: null }) }),
    );
    expect(await client().test()).toMatchObject({
      ok: false,
      detail: expect.stringContaining("premium"),
    });
  });

  it("test(): a rejected key", async () => {
    mockFetch(() => pmError("authentication_failed", "auth failed"));
    const out = await client().test();
    expect(out.ok).toBe(false);
    expect(out.detail).toContain("rejected the API key");
  });

  const ctx = (body: unknown, seen: { url?: string; auth?: string } = {}): ProbeCtx => ({
    json: <T>(url: string, init?: { headers?: Record<string, string> }) => {
      seen.url = url;
      seen.auth = init?.headers?.authorization;
      return Promise.resolve(body as T);
    },
    text: () => Promise.resolve(""),
    fetch: () => Promise.reject(new Error("no network")),
    signal: new AbortController().signal,
  });

  it("health check: one account call with the key in the header", async () => {
    const seen: { url?: string; auth?: string } = {};
    const body = { status: "success", customer_id: 5, premium_until: Date.now() / 1000 + 86_400 };
    expect(await premiumizeModule.health.check(ctx(body, seen), KEY)).toBe("premium");
    expect(seen.url).toBe("https://www.premiumize.me/api/account/info");
    expect(seen.auth).toBe(`Bearer ${KEY}`);
  });

  it("health check: an error envelope is not an account", async () => {
    const check = premiumizeModule.health.check(
      ctx({ status: "error", code: "authentication_failed", message: KEY }),
      KEY,
    );
    await expect(check).rejects.toBeInstanceOf(BadData);
    await expect(check).rejects.not.toThrow(KEY);
  });

  it("reads error envelopes", () => {
    expect(readPremiumizeError({ status: "error", code: "permission_denied" })).toMatchObject({
      providerCode: "permission_denied",
      code: "subscription",
    });
    expect(readPremiumizeError("text")).toEqual({ text: "text", providerCode: null });
  });
});
