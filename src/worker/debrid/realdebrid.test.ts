import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { DebridFile, PlayTarget } from "../core/types.ts";
import {
  json,
  memoryKv,
  mockFetch,
  notFound,
  type RecordedRequest,
} from "../sources/fetch-mock.ts";
import { createDebridProvider } from "./index.ts";
import { createRealDebridProvider, rdFileIdForIndex } from "./realdebrid.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const KEY = "rd-secret-key-000001";
const H = "c".repeat(40);

const selectFile = vi.fn((files: DebridFile[], t: PlayTarget): DebridFile | null => {
  const tag = `S01E${String(t.episode ?? 0).padStart(2, "0")}`;
  return files.find((f) => f.name.endsWith(".mkv") && f.name.includes(tag)) ?? null;
});

const target = (over: Partial<PlayTarget> = {}): PlayTarget => ({
  infoHash: H,
  type: "series",
  season: 1,
  episode: 2,
  ...over,
});

/** torrents/info in the documented shape; file ids are 1-based. */
const files = (selected: number[]) => [
  { id: 1, path: "/Show.S01/Show.S01E01.mkv", bytes: 100, selected: selected.includes(1) ? 1 : 0 },
  { id: 2, path: "/Show.S01/Show.S01E02.mkv", bytes: 110, selected: selected.includes(2) ? 1 : 0 },
  { id: 3, path: "/Show.S01/Show.S01E03.mkv", bytes: 120, selected: selected.includes(3) ? 1 : 0 },
];

const fast = { selectFile, pollIntervalMs: 1, pollTimeoutMs: 20 };

function route(handlers: Record<string, (req: RecordedRequest) => Response>) {
  return (req: RecordedRequest) => {
    const h = handlers[`${req.method} ${req.url.pathname}`];
    return h ? h(req) : notFound(req);
  };
}

describe("Real-Debrid", () => {
  it("availability is unknown for every hash and makes no request", async () => {
    const calls = mockFetch(() => json({}));
    const res = await createRealDebridProvider(KEY, fast).checkAvailability([H, "d".repeat(40)]);
    expect([...res.values()]).toEqual([{ cached: null }, { cached: null }]);
    expect(calls).toHaveLength(0);
  });

  it("new torrent: addMagnet → select the chosen file → downloaded → link mapping → unrestrict", async () => {
    const kv = memoryKv();
    let infoCalls = 0;
    const calls = mockFetch(
      route({
        "GET /rest/1.0/torrents": () =>
          json([{ id: "OTHER", hash: "e".repeat(40), status: "downloaded" }]),
        "POST /rest/1.0/torrents/addMagnet": () => json({ id: "T1", uri: "https://x/T1" }, 201),
        "GET /rest/1.0/torrents/info/T1": () => {
          infoCalls++;
          if (infoCalls === 1)
            return json({ id: "T1", hash: H, status: "magnet_conversion", files: [], links: [] });
          if (infoCalls === 2)
            return json({
              id: "T1",
              hash: H,
              status: "waiting_files_selection",
              files: files([]),
              links: [],
            });
          if (infoCalls === 3)
            return json({
              id: "T1",
              hash: H,
              status: "downloading",
              progress: 50,
              files: files([2]),
              links: [],
            });
          return json({
            id: "T1",
            hash: H,
            status: "downloaded",
            progress: 100,
            files: files([2]),
            links: ["https://real-debrid.com/d/E02"],
          });
        },
        "POST /rest/1.0/torrents/selectFiles/T1": () => new Response(null, { status: 204 }),
        "POST /rest/1.0/unrestrict/link": (req) =>
          json({
            id: "U",
            filename: "Show.S01E02.mkv",
            download: `https://dl.example/${new URLSearchParams(req.body ?? "").get("link")?.slice(-3)}`,
          }),
      }),
    );
    const rd = createRealDebridProvider(KEY, { ...fast, cache: kv });
    expect(await rd.resolve(target())).toEqual({
      status: "ok",
      url: "https://dl.example/E02",
      filename: "Show.S01E02.mkv",
    });
    const select = calls.find((c) => c.url.pathname.includes("selectFiles"));
    expect(new URLSearchParams(select?.body ?? "").get("files")).toBe("2");
    const add = calls.find((c) => c.url.pathname.endsWith("addMagnet"));
    expect(new URLSearchParams(add?.body ?? "").get("magnet")).toBe(`magnet:?xt=urn:btih:${H}`);
    expect(calls.every((c) => c.headers.get("authorization") === `Bearer ${KEY}`)).toBe(true);
    expect([...kv.store.keys()][0]).toMatch(
      new RegExp(`^dl:v2:realdebrid:[0-9a-f]{32}:${H}:s1e2:-$`),
    );
  });

  it("reuses an existing downloaded torrent and maps links[] to SELECTED files in order", async () => {
    const calls = mockFetch(
      route({
        "GET /rest/1.0/torrents": () =>
          json([{ id: "T2", hash: H.toUpperCase(), status: "downloaded" }]),
        "GET /rest/1.0/torrents/info/T2": () =>
          json({
            id: "T2",
            status: "downloaded",
            files: files([1, 3]),
            links: ["https://rd/l1", "https://rd/l3"],
          }),
        "POST /rest/1.0/unrestrict/link": (req) =>
          json({
            download: `https://dl.example/${new URLSearchParams(req.body ?? "").get("link")?.slice(-2)}`,
          }),
      }),
    );
    const res = await createRealDebridProvider(KEY, fast).resolve(target({ episode: 3 }));
    expect(res).toEqual({
      status: "ok",
      url: "https://dl.example/l3",
      filename: "Show.S01E03.mkv",
    });
    expect(calls.some((c) => c.url.pathname.endsWith("addMagnet"))).toBe(false);
  });

  it("adds a fresh copy when the existing torrent has a different episode selected", async () => {
    const calls = mockFetch(
      route({
        "GET /rest/1.0/torrents": () => json([{ id: "T2", hash: H, status: "downloaded" }]),
        "GET /rest/1.0/torrents/info/T2": () =>
          json({ id: "T2", status: "downloaded", files: files([1]), links: ["https://rd/l1"] }),
        "POST /rest/1.0/torrents/addMagnet": () => json({ id: "T3" }, 201),
        "GET /rest/1.0/torrents/info/T3": () =>
          json({ id: "T3", status: "waiting_files_selection", files: files([]), links: [] }),
        "POST /rest/1.0/torrents/selectFiles/T3": () => new Response(null, { status: 204 }),
      }),
    );
    // never becomes "downloaded" within the poll window; uncached playback allowed → downloading
    const res = await createRealDebridProvider(KEY, fast).resolve(target({ allowUncached: true }));
    expect(res).toEqual({ status: "downloading", progress: null });
    expect(calls.filter((c) => c.url.pathname.endsWith("addMagnet"))).toHaveLength(1);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("cached-only playback: a copy that isn't downloaded at once is deleted → not_cached", async () => {
    const calls = mockFetch(
      route({
        "GET /rest/1.0/torrents": () => json([]),
        "POST /rest/1.0/torrents/addMagnet": () => json({ id: "T5" }, 201),
        "GET /rest/1.0/torrents/info/T5": () =>
          json({ id: "T5", status: "waiting_files_selection", files: files([]), links: [] }),
        "POST /rest/1.0/torrents/selectFiles/T5": () => new Response(null, { status: 204 }),
        "DELETE /rest/1.0/torrents/delete/T5": () => new Response(null, { status: 204 }),
      }),
    );
    expect(await createRealDebridProvider(KEY, fast).resolve(target())).toEqual({
      status: "error",
      message: "Not cached on Real-Debrid",
      code: "not_cached",
    });
    const select = calls.find((c) => c.url.pathname.endsWith("selectFiles/T5"));
    // RD file ids are 1-based: E02 is the torrent's second file (index 1) → id "2"
    expect(new URLSearchParams(select?.body ?? "").get("files")).toBe(rdFileIdForIndex(1));
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
  });

  it("private torrent: added from its .torrent and kept (never deleted) when not cached", async () => {
    const torrent = new TextEncoder().encode("d4:infod4:name1:p7:privatei1eee");
    const calls = mockFetch(
      route({
        "GET /rest/1.0/torrents": () => json([]),
        "PUT /rest/1.0/torrents/addTorrent": () => json({ id: "T6" }, 201),
        "GET /rest/1.0/torrents/info/T6": () =>
          json({ id: "T6", status: "waiting_files_selection", files: files([]), links: [] }),
        "POST /rest/1.0/torrents/selectFiles/T6": () => new Response(null, { status: 204 }),
      }),
    );
    const res = await createRealDebridProvider(KEY, fast).resolve(
      target({ private: true, torrentFile: torrent }),
    );
    expect(res).toEqual({ status: "downloading", progress: null });
    const add = calls.find((c) => c.url.pathname.endsWith("/addTorrent"));
    expect(add?.raw).toEqual(torrent);
    expect(add?.headers.get("content-type")).toBe("application/x-bittorrent");
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
    expect(calls.some((c) => c.url.pathname.endsWith("/addMagnet"))).toBe(false);
  });

  it("private torrent without a file: adds the tracker magnet", async () => {
    const magnet = `magnet:?xt=urn:btih:${H}&tr=https%3A%2F%2Ft.example%2Fannounce`;
    const calls = mockFetch(
      route({
        "GET /rest/1.0/torrents": () => json([]),
        "POST /rest/1.0/torrents/addMagnet": () => json({ id: "T7" }, 201),
        "GET /rest/1.0/torrents/info/T7": () =>
          json({ id: "T7", status: "magnet_conversion", files: [], links: [] }),
      }),
    );
    const res = await createRealDebridProvider(KEY, fast).resolve(
      target({ private: true, magnet }),
    );
    expect(res).toEqual({ status: "downloading", progress: null });
    const add = calls.find((c) => c.url.pathname.endsWith("/addMagnet"));
    expect(new URLSearchParams(add?.body ?? "").get("magnet")).toBe(magnet);
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
  });

  it("maps failed torrent statuses to clear errors", async () => {
    const cases: Record<string, string> = {
      magnet_error: "Real-Debrid could not read this magnet (magnet_error)",
      virus: "Real-Debrid flagged this torrent as a virus",
      dead: "This torrent is dead on Real-Debrid (no seeders)",
      error: "Real-Debrid reported an error for this torrent",
    };
    for (const [status, message] of Object.entries(cases)) {
      mockFetch(
        route({
          "GET /rest/1.0/torrents": () => json([]),
          "POST /rest/1.0/torrents/addMagnet": () => json({ id: "T6" }, 201),
          "GET /rest/1.0/torrents/info/T6": () =>
            json({ id: "T6", status, files: files([]), links: [] }),
        }),
      );
      expect(await createRealDebridProvider(KEY, fast).resolve(target())).toEqual({
        status: "error",
        message,
        code: "failed",
      });
    }
  });

  it("reports progress for a torrent still downloading the chosen file", async () => {
    mockFetch(
      route({
        "GET /rest/1.0/torrents": () => json([{ id: "T4", hash: H, status: "downloading" }]),
        "GET /rest/1.0/torrents/info/T4": () =>
          json({ id: "T4", status: "downloading", progress: 37, files: files([2]), links: [] }),
      }),
    );
    expect(await createRealDebridProvider(KEY, fast).resolve(target())).toEqual({
      status: "downloading",
      progress: 37,
    });
  });

  it("maps provider error payloads and auth failures to clear messages", async () => {
    mockFetch(
      route({
        "GET /rest/1.0/torrents": () => json([]),
        "POST /rest/1.0/torrents/addMagnet": () =>
          json({ error: "infringing_file", error_code: 35 }, 451),
      }),
    );
    expect(await createRealDebridProvider(KEY, fast).resolve(target())).toEqual({
      status: "error",
      message: "Real-Debrid error (HTTP 451): file blocked by Real-Debrid (infringing_file)",
      code: "blocked",
    });

    mockFetch(
      route({
        "GET /rest/1.0/torrents": () => json([]),
        "POST /rest/1.0/torrents/addMagnet": () =>
          json({ error: "too_many_active_downloads", error_code: 21 }, 509),
      }),
    );
    expect(await createRealDebridProvider(KEY, fast).resolve(target())).toMatchObject({
      code: "account_limit",
    });

    mockFetch(() => json({ error: "bad_token", error_code: 8 }, 401));
    const res = await createRealDebridProvider(KEY, fast).resolve(target());
    expect(res).toEqual({
      status: "error",
      message: "Real-Debrid rejected the API key (HTTP 401): bad or expired API token",
      code: "auth",
    });
    expect(JSON.stringify(res)).not.toContain(KEY);
  });

  it("test() reports premium status and expiry only", async () => {
    mockFetch(() =>
      json({
        id: 1,
        username: "someone",
        email: "a@b.c",
        type: "premium",
        expiration: "2027-03-01T00:00:00.000Z",
      }),
    );
    expect(await createRealDebridProvider(KEY, fast).test()).toEqual({
      ok: true,
      detail: "premium, expires 2027-03-01",
    });
    mockFetch(() => json({ type: "free", expiration: null }));
    expect(await createRealDebridProvider(KEY, fast).test()).toEqual({
      ok: false,
      detail: "free account (premium required)",
    });
  });
});

describe("createDebridProvider", () => {
  it("returns the provider for each id", () => {
    expect(createDebridProvider("torbox", KEY, { selectFile }).id).toBe("torbox");
    expect(createDebridProvider("realdebrid", KEY, { selectFile }).id).toBe("realdebrid");
  });
});
