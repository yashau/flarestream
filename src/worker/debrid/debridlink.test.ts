import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { DebridFile, PlayTarget } from "../core/types.ts";
import {
  json,
  memoryKv,
  mockFetch,
  notFound,
  type RecordedRequest,
} from "../sources/fetch-mock.ts";
import { clearBudgetMemory } from "./budget.ts";
import {
  createDebridLinkProvider,
  DEBRIDLINK_UNCACHED_ADDS_PER_HOUR,
  describeAccount,
} from "./debridlink.ts";
import { readDebridLinkError } from "./debridlink-api.ts";
import { debridLinkModule } from "./debridlink-module.ts";
import type { ProbeCtx } from "../diagnostics/probe.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  clearBudgetMemory();
});

const KEY = "dl-secret-key-000001";
const H = "e".repeat(40);
const NOW = 1_800_000_000_000;
const IP = "203.0.113.7";

const selectFile = vi.fn((files: DebridFile[], t: PlayTarget): DebridFile | null => {
  if (t.episode === null) return files.find((f) => f.name.endsWith(".mkv")) ?? null;
  const tag = `S01E${String(t.episode).padStart(2, "0")}`;
  return files.find((f) => f.name.endsWith(".mkv") && f.name.includes(tag)) ?? null;
});

const deps = () => ({ selectFile, cache: memoryKv(), now: () => NOW });

const movie = (over: Partial<PlayTarget> = {}): PlayTarget => ({
  infoHash: H,
  type: "movie",
  season: null,
  episode: null,
  clientIp: IP,
  ...over,
});
const episode = (over: Partial<PlayTarget> = {}) =>
  movie({ type: "series", season: 1, episode: 2, ...over });

const link = (n: number) => `https://seed1.dl.example/dl/file-${n}`;

/** a seedbox torrent in the documented shape */
function torrent(over: Record<string, unknown> = {}, percent = 100) {
  return {
    id: "abc123",
    name: "Show.S01",
    created: NOW / 1000 - 5,
    hashString: H,
    status: percent === 100 ? 100 : 4,
    totalSize: 330,
    downloadPercent: percent,
    isZip: false,
    files: [1, 2, 3].map((n) => ({
      id: `abc123-${n}`,
      name: `Show.S01/Show.S01E0${n}.mkv`,
      size: 100 + n,
      downloadUrl: link(n),
      downloadPercent: percent,
    })),
    ...over,
  };
}

const ok = (value: unknown, extra: Record<string, unknown> = {}) =>
  json({ success: true, value, ...extra });
const fail = (error: string, status = 400) => json({ success: false, error }, status);

function route(handlers: Record<string, (req: RecordedRequest) => Response>) {
  return (req: RecordedRequest) => {
    const path = req.url.pathname.replace("/api/v2", "");
    const h = handlers[`${req.method} ${path}`];
    return h ? h(req) : notFound(req);
  };
}

const bodyOf = (req: RecordedRequest) => JSON.parse(req.body ?? "{}") as Record<string, unknown>;

describe("Debrid-Link availability", () => {
  it("is unknown for every hash and makes no request", async () => {
    const calls = mockFetch(() => json({}));
    const res = await createDebridLinkProvider(KEY, deps()).checkAvailability([H, "f".repeat(40)]);
    expect([...res.values()]).toEqual([{ cached: null }, { cached: null }]);
    expect(calls).toHaveLength(0);
  });
});

describe("Debrid-Link resolve", () => {
  it("cached movie: adds the bare hash with the viewer IP and plays the file's link", async () => {
    const calls = mockFetch(
      route({ "POST /seedbox/add": () => ok(torrent({ files: [torrent().files[0]] })) }),
    );
    const r = await createDebridLinkProvider(KEY, deps()).resolve(movie());
    expect(r).toEqual({
      status: "ok",
      url: link(1),
      filename: "Show.S01E01.mkv",
      added: "abc123",
    });
    expect(calls).toHaveLength(1);
    const req = calls[0] as RecordedRequest;
    expect(bodyOf(req)).toEqual({ url: H, ip: IP });
    expect(req.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(req.headers.get("content-type")).toBe("application/json");
    expect(req.url.toString()).not.toContain(KEY);
  });

  it("episode in a season pack: picks the episode's file", async () => {
    mockFetch(route({ "POST /seedbox/add": () => ok(torrent()) }));
    const r = await createDebridLinkProvider(KEY, deps()).resolve(episode());
    expect(r.status === "ok" && r.url).toBe(link(2));
  });

  it("omits the ip field without a viewer IP", async () => {
    const calls = mockFetch(route({ "POST /seedbox/add": () => ok(torrent()) }));
    await createDebridLinkProvider(KEY, deps()).resolve(episode({ clientIp: null }));
    expect(bodyOf(calls[0] as RecordedRequest)).toEqual({ url: H });
  });

  it("a zip listing is re-read with every file (ids + viewer IP in the query)", async () => {
    const zipped = torrent({
      isZip: true,
      files: [{ id: "abc123-0", name: "Show.S01.zip", size: 1, downloadUrl: link(0) }],
    });
    const calls = mockFetch(
      route({
        "POST /seedbox/add": () => ok(zipped),
        "GET /seedbox/list": () => ok([torrent()]),
      }),
    );
    const r = await createDebridLinkProvider(KEY, deps()).resolve(episode({ episode: 3 }));
    expect(r.status === "ok" && r.url).toBe(link(3));
    const list = calls[1] as RecordedRequest;
    expect(list.url.searchParams.get("ids")).toBe("abc123");
    expect(list.url.searchParams.get("ip")).toBe(IP);
  });

  it("the link is cached: a second play makes no request", async () => {
    const d = deps();
    const calls = mockFetch(route({ "POST /seedbox/add": () => ok(torrent()) }));
    const client = createDebridLinkProvider(KEY, d);
    await client.resolve(episode());
    const again = await client.resolve(episode());
    expect(again).toEqual({ status: "ok", url: link(2), filename: "Show.S01E02.mkv" });
    expect(calls).toHaveLength(1);
  });

  it("a torrent the account already held is not reported as added", async () => {
    mockFetch(route({ "POST /seedbox/add": () => ok(torrent({ created: NOW / 1000 - 86_400 })) }));
    const r = await createDebridLinkProvider(KEY, deps()).resolve(episode());
    expect(r.status).toBe("ok");
    expect(r).not.toHaveProperty("added");
  });

  it("not cached, cached-only: stops after the hash add, nothing added", async () => {
    const calls = mockFetch(route({ "POST /seedbox/add": () => fail("notAddTorrent") }));
    const r = await createDebridLinkProvider(KEY, deps()).resolve(episode());
    expect(r).toEqual({
      status: "error",
      message: "Not cached on Debrid-Link",
      code: "not_cached",
    });
    expect(calls).toHaveLength(1);
  });

  it("not cached, uncached allowed: adds the magnet and reports the queued download", async () => {
    const calls = mockFetch(
      route({
        "POST /seedbox/add": (req) =>
          bodyOf(req).url === H ? fail("notAddTorrent") : ok(torrent({ id: "new1" }, 0)),
      }),
    );
    const r = await createDebridLinkProvider(KEY, deps()).resolve(episode({ allowUncached: true }));
    expect(r).toEqual({ status: "downloading", progress: 0, queued: true, added: "new1" });
    const magnet = bodyOf(calls[1] as RecordedRequest);
    expect(String(magnet.url)).toMatch(new RegExp(`^magnet:\\?xt=urn:btih:${H}`));
    expect(magnet.ip).toBe(IP);
  });

  it("uncached adds stop at the hourly budget", async () => {
    const d = deps();
    mockFetch(
      route({
        "POST /seedbox/add": (req) =>
          bodyOf(req).url === H ? fail("notAddTorrent") : ok(torrent({ id: "new1" }, 0)),
      }),
    );
    const client = createDebridLinkProvider(KEY, d);
    for (let i = 0; i < DEBRIDLINK_UNCACHED_ADDS_PER_HOUR; i++) {
      expect((await client.resolve(episode({ allowUncached: true }))).status).toBe("downloading");
    }
    const r = await client.resolve(episode({ allowUncached: true }));
    expect(r.status === "error" && r.code).toBe("uncached_limit");
  });

  it("cached-only: a fresh add that is not downloaded is removed again", async () => {
    const calls = mockFetch(
      route({
        "POST /seedbox/add": () => ok(torrent({}, 40)),
        "DELETE /seedbox/abc123/remove": () => ok(null),
      }),
    );
    const r = await createDebridLinkProvider(KEY, deps()).resolve(episode());
    expect(r.status === "error" && r.code).toBe("not_cached");
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      "POST /api/v2/seedbox/add",
      "DELETE /api/v2/seedbox/abc123/remove",
    ]);
  });

  it("uncached allowed: a fresh add still downloading is kept and reported", async () => {
    mockFetch(route({ "POST /seedbox/add": () => ok(torrent({}, 40)) }));
    const r = await createDebridLinkProvider(KEY, deps()).resolve(episode({ allowUncached: true }));
    expect(r).toEqual({ status: "downloading", progress: 40, added: "abc123" });
  });

  it("the person's own torrent still downloading is never removed", async () => {
    const old = torrent({ created: NOW / 1000 - 86_400 }, 40);
    const calls = mockFetch(route({ "POST /seedbox/add": () => ok(old) }));
    const r = await createDebridLinkProvider(KEY, deps()).resolve(episode());
    expect(r).toEqual({ status: "downloading", progress: 40 });
    expect(calls).toHaveLength(1);
  });

  it("no playable file: a fresh add is removed again", async () => {
    const calls = mockFetch(
      route({
        "POST /seedbox/add": () => ok(torrent()),
        "DELETE /seedbox/abc123/remove": () => ok(null),
      }),
    );
    const r = await createDebridLinkProvider(KEY, deps()).resolve(episode({ episode: 9 }));
    expect(r.status === "error" && r.code).toBe("no_file");
    expect(calls).toHaveLength(2);
  });

  it("an invalid hash makes no request", async () => {
    const calls = mockFetch(() => json({}));
    const r = await createDebridLinkProvider(KEY, deps()).resolve(movie({ infoHash: "xyz" }));
    expect(r.status).toBe("error");
    expect(calls).toHaveLength(0);
  });
});

describe("Debrid-Link errors", () => {
  it.each([
    ["badToken", 401, "auth"],
    ["unverifiedEmail", 403, "subscription"],
    ["maxTransfer", 400, "no_slot"],
    ["maxTorrent", 400, "account_limit"],
    ["torrentTooBig", 400, "account_limit"],
    ["infringingFile", 400, "blocked"],
    ["serverNotAllowed", 403, "account_limit"],
    ["internalError", 500, "provider"],
  ] as const)("%s (HTTP %i) → %s, key never shown", async (error, status, code) => {
    mockFetch(() => fail(error, status));
    const r = await createDebridLinkProvider(KEY, deps()).resolve(movie({ allowUncached: true }));
    expect(r.status === "error" && r.code).toBe(code);
    expect(JSON.stringify(r)).not.toContain(KEY);
  });

  it("the flood limit is reported once and never retried", async () => {
    for (const status of [429, 403, 200]) {
      const calls = mockFetch(() => fail("floodDetected", status));
      const r = await createDebridLinkProvider(KEY, deps()).resolve(movie());
      expect(r.status === "error" && r.code).toBe("rate_limited");
      expect(r.status === "error" && r.message).toMatch(/about an hour/);
      expect(calls).toHaveLength(1);
      vi.unstubAllGlobals();
    }
  });

  it("a server error is not retried either", async () => {
    const calls = mockFetch(() => json({}, 503));
    const r = await createDebridLinkProvider(KEY, deps()).resolve(movie());
    expect(r.status === "error" && r.code).toBe("network");
    expect(calls).toHaveLength(1);
  });

  it("reads error bodies", () => {
    expect(readDebridLinkError({ success: false, error: "badToken" })).toMatchObject({
      providerCode: "badToken",
      code: "auth",
    });
    expect(readDebridLinkError({ error: "somethingNew", error_description: "why" })).toEqual({
      text: "why",
      providerCode: "somethingNew",
    });
    expect(readDebridLinkError({ error: "toString" }).code).toBeUndefined();
  });
});

describe("Debrid-Link account", () => {
  it("test(): premium with expiry, key in the header only", async () => {
    const calls = mockFetch(
      route({
        "GET /account/infos": () =>
          ok({ accountType: 1, premiumLeft: 86_400 * 10, serverDetected: false }),
      }),
    );
    const r = await createDebridLinkProvider(KEY, deps()).test();
    expect(r).toEqual({ ok: true, detail: "premium, expires 2027-01-25" });
    expect((calls[0] as RecordedRequest).url.toString()).not.toContain(KEY);
  });

  it("test(): surfaces serverDetected", async () => {
    mockFetch(() => ok({ accountType: 2, serverDetected: true }));
    const r = await createDebridLinkProvider(KEY, deps()).test();
    expect(r.ok).toBe(true);
    expect(r.detail).toMatch(/^lifetime premium; .*serverDetected/);
  });

  it("test(): a free account is not ok; a rejected key never shows the key", async () => {
    expect(describeAccount({ accountType: 0 }, NOW)).toEqual({
      ok: false,
      detail: "free account (premium required)",
    });
    mockFetch(() => fail("badToken", 401));
    const r = await createDebridLinkProvider(KEY, deps()).test();
    expect(r.ok).toBe(false);
    expect(r.detail).not.toContain(KEY);
  });

  it("health check: plan, and the serverDetected warning", async () => {
    const ctx = (value: unknown): ProbeCtx => ({
      json: <T>() => Promise.resolve({ success: true, value } as T),
      text: () => Promise.resolve(""),
      fetch: () => Promise.reject(new Error("no network in tests")),
      signal: new AbortController().signal,
    });
    const check = debridLinkModule.health.check;
    expect(await check(ctx({ accountType: 1, serverDetected: false }), KEY)).toBe("premium");
    expect(await check(ctx({ accountType: 0 }), KEY)).toBe("free (premium needed)");
    expect(await check(ctx({ accountType: 1, serverDetected: true }), KEY)).toMatch(
      /^premium; .*serverDetected/,
    );
  });
});
