import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { DebridFile, PlayTarget } from "../core/types.ts";
import {
  json,
  memoryKv,
  mockFetch,
  notFound,
  type RecordedRequest,
} from "../sources/fetch-mock.ts";
import { createTorboxProvider } from "./torbox.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const KEY = "torbox-secret-key-0001";
const H1 = "a".repeat(40);
const H2 = "b".repeat(40);

/** Engine stand-in: picks the episode file by SxxEyy, or the largest video for movies. */
const selectFile = vi.fn((files: DebridFile[], t: PlayTarget): DebridFile | null => {
  const videos = files.filter((f) => /\.(mkv|mp4)$/.test(f.name));
  if (t.season !== null && t.episode !== null) {
    const tag = `S${String(t.season).padStart(2, "0")}E${String(t.episode).padStart(2, "0")}`;
    return videos.find((f) => f.name.includes(tag)) ?? null;
  }
  return videos.sort((a, b) => b.sizeBytes - a.sizeBytes)[0] ?? null;
});

const ok = <T>(data: T) => json({ success: true, error: null, detail: "ok", data });

/** mylist torrent in the documented shape (progress 0..1). */
const torrent = (over: Record<string, unknown> = {}) => ({
  id: 42,
  hash: H1,
  download_state: "cached",
  download_finished: true,
  download_present: true,
  progress: 1,
  files: [
    { id: 0, name: "Show.S01/Show.S01E01.mkv", short_name: "Show.S01E01.mkv", size: 100 },
    { id: 1, name: "Show.S01/Show.S01E02.mkv", short_name: "Show.S01E02.mkv", size: 110 },
    { id: 2, name: "Show.S01/info.nfo", short_name: "info.nfo", size: 1 },
  ],
  ...over,
});

const target = (over: Partial<PlayTarget> = {}): PlayTarget => ({
  infoHash: H1,
  type: "series",
  season: 1,
  episode: 2,
  ...over,
});

function route(handlers: Record<string, (req: RecordedRequest) => Response>) {
  return (req: RecordedRequest) => {
    const h = handlers[`${req.method} ${req.url.pathname}`];
    return h ? h(req) : notFound(req);
  };
}

describe("TorBox availability", () => {
  it("batches hashes (100 per POST), uses format=object + list_files and maps files", async () => {
    const hashes = Array.from({ length: 250 }, (_, i) => i.toString(16).padStart(40, "0"));
    const calls = mockFetch(
      route({
        "POST /v1/api/torrents/checkcached": (req) => {
          const body = JSON.parse(req.body ?? "{}") as { hashes: string[] };
          const first = body.hashes[0] as string;
          return ok({
            [first]: {
              name: "Pack",
              size: 10,
              hash: first,
              files: [{ name: "Pack/a.mkv", size: 10 }],
            },
          });
        },
      }),
    );
    const res = await createTorboxProvider(KEY, { selectFile }).checkAvailability([
      ...hashes,
      "not-a-hash",
    ]);
    expect(calls).toHaveLength(3);
    expect(
      calls.map((c) => (JSON.parse(c.body ?? "{}") as { hashes: string[] }).hashes.length),
    ).toEqual([100, 100, 50]);
    for (const c of calls) {
      expect(c.url.searchParams.get("format")).toBe("object");
      expect(c.url.searchParams.get("list_files")).toBe("true");
      expect(c.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    }
    expect(res.get(hashes[0] as string)).toEqual({
      cached: true,
      files: [{ id: "0", name: "Pack/a.mkv", sizeBytes: 10 }],
    });
    expect(res.get(hashes[1] as string)).toEqual({ cached: false });
    expect(res.get(hashes[100] as string)?.cached).toBe(true);
    expect(res.get("not-a-hash")).toEqual({ cached: null });
  });

  it("accepts uppercase input, list-shaped data, and degrades to unknown on errors", async () => {
    let n = 0;
    mockFetch(() => (n++ === 0 ? ok([{ hash: H1.toUpperCase(), files: [] }]) : json({}, 500)));
    const tb = createTorboxProvider(KEY, { selectFile });
    const first = await tb.checkAvailability([H1.toUpperCase(), H2]);
    expect(first.get(H1.toUpperCase())).toEqual({ cached: true, files: [] });
    expect(first.get(H2)).toEqual({ cached: false });
    const second = await tb.checkAvailability([H2]);
    expect(second.get(H2)).toEqual({ cached: null });
  });

  it("throws on a rejected key (nothing will work), without the key in the message", async () => {
    mockFetch(() =>
      json({ success: false, error: "BAD_TOKEN", detail: "Invalid token.", data: null }, 403),
    );
    const err = (await createTorboxProvider(KEY, { selectFile })
      .checkAvailability([H1])
      .catch((e: unknown) => e)) as Error;
    expect(err.message).toBe("TorBox rejected the API key (HTTP 403): BAD_TOKEN - Invalid token.");
    expect(err.message).not.toContain(KEY);
  });
});

describe("TorBox resolve", () => {
  it("reuses an existing torrent, picks the episode file and requests a link", async () => {
    const kv = memoryKv();
    const calls = mockFetch(
      route({
        "GET /v1/api/torrents/mylist": () => ok([torrent({ hash: H2, id: 7 }), torrent()]),
        "GET /v1/api/torrents/requestdl": () => ok("https://cdn.torbox.example/dl/abc"),
      }),
    );
    const tb = createTorboxProvider(KEY, { selectFile, cache: kv });
    expect(await tb.resolve(target())).toEqual({
      status: "ok",
      url: "https://cdn.torbox.example/dl/abc",
      filename: "Show.S01E02.mkv",
    });
    const dl = calls.find((c) => c.url.pathname.endsWith("/requestdl"));
    expect(dl?.url.searchParams.get("token")).toBe(KEY);
    expect(dl?.url.searchParams.get("torrent_id")).toBe("42");
    expect(dl?.url.searchParams.get("file_id")).toBe("1");
    expect(dl?.url.searchParams.get("redirect")).toBe("false");
    expect(calls.some((c) => c.url.pathname.endsWith("/createtorrent"))).toBe(false);

    // cached in KV, keyed without the API key; second resolve makes no calls
    const keys = [...kv.store.keys()];
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(new RegExp(`^dl:v1:torbox:[0-9a-f]{32}:${H1}:s1e2$`));
    expect(keys.join()).not.toContain(KEY);
    const before = calls.length;
    expect((await tb.resolve(target())).status).toBe("ok");
    expect(calls.length).toBe(before);
  });

  it("honours a valid file hint and ignores an invalid one", async () => {
    mockFetch(
      route({
        "GET /v1/api/torrents/mylist": () => ok([torrent()]),
        "GET /v1/api/torrents/requestdl": (req) =>
          ok(`https://cdn.example/${req.url.searchParams.get("file_id")}`),
      }),
    );
    const tb = createTorboxProvider(KEY, { selectFile });
    expect(await tb.resolve(target({ fileId: "0" }))).toMatchObject({
      url: "https://cdn.example/0",
    });
    expect(await tb.resolve(target({ fileId: "2" }))).toMatchObject({
      url: "https://cdn.example/1",
    });
    expect(await tb.resolve(target({ fileId: "99" }))).toMatchObject({
      url: "https://cdn.example/1",
    });
  });

  it("adds a new torrent from a magnet when it isn't in the list", async () => {
    const calls = mockFetch(
      route({
        "GET /v1/api/torrents/mylist": (req) =>
          req.url.searchParams.get("id") === "43" ? ok(torrent({ id: 43 })) : ok([]),
        "POST /v1/api/torrents/createtorrent": () => ok({ torrent_id: 43, hash: H1, auth_id: "x" }),
        "GET /v1/api/torrents/requestdl": () => ok("https://cdn.example/new"),
      }),
    );
    const res = await createTorboxProvider(KEY, { selectFile }).resolve(
      target({ title: "Show S01" }),
    );
    expect(res).toMatchObject({ status: "ok", url: "https://cdn.example/new" });
    const create = calls.find((c) => c.url.pathname.endsWith("/createtorrent"));
    const form = new URLSearchParams(create?.body ?? "");
    expect(form.get("magnet")).toBe(`magnet:?xt=urn:btih:${H1}&dn=Show%20S01`);
    expect(form.get("allow_zip")).toBe("false");
  });

  it("reports downloading progress (percent) and queued torrents", async () => {
    mockFetch(
      route({
        "GET /v1/api/torrents/mylist": () =>
          ok([
            torrent({
              download_state: "downloading",
              download_finished: false,
              download_present: false,
              progress: 0.4567,
            }),
          ]),
      }),
    );
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toEqual({
      status: "downloading",
      progress: 45.7,
    });

    mockFetch(
      route({
        "GET /v1/api/torrents/mylist": () => ok([]),
        "POST /v1/api/torrents/createtorrent": () => ok({ queued_id: 9 }),
      }),
    );
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toEqual({
      status: "downloading",
      progress: null,
    });
  });

  it("maps failures, rate limits and missing files to error results", async () => {
    mockFetch(
      route({
        "GET /v1/api/torrents/mylist": () => ok([torrent({ download_state: "failed (no seeds)" })]),
      }),
    );
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toMatchObject({
      status: "error",
      message: "TorBox could not download this torrent (failed (no seeds))",
    });

    mockFetch(route({ "GET /v1/api/torrents/mylist": () => ok([torrent()]) }));
    expect(
      await createTorboxProvider(KEY, { selectFile }).resolve(target({ episode: 9 })),
    ).toMatchObject({
      status: "error",
      message: "No playable file found in this torrent",
    });

    mockFetch(() =>
      json({ success: false, error: "RATE_LIMIT_EXCEEDED", detail: "slow down" }, 429, {
        "retry-after": "60",
      }),
    );
    const limited = await createTorboxProvider(KEY, { selectFile }).resolve(target());
    expect(limited).toEqual({
      status: "error",
      message: "TorBox rate limit reached (retry in 60s): RATE_LIMIT_EXCEEDED - slow down",
    });

    // HTTP 200 with an error envelope
    mockFetch(() => json({ success: false, error: "BAD_TOKEN", detail: "bad" }));
    const bad = await createTorboxProvider(KEY, { selectFile }).resolve(target());
    expect(bad).toEqual({
      status: "error",
      message: "TorBox rejected the API key: BAD_TOKEN - bad",
    });
  });

  it("rejects malformed hashes without calling TorBox", async () => {
    const calls = mockFetch(() => ok([]));
    expect(
      (await createTorboxProvider(KEY, { selectFile }).resolve(target({ infoHash: "xyz" }))).status,
    ).toBe("error");
    expect(calls).toHaveLength(0);
  });
});

describe("TorBox test()", () => {
  it("reports plan and expiry without personal data", async () => {
    mockFetch(() =>
      ok({
        id: 1,
        email: "someone@example.com",
        plan: 2,
        premium_expires_at: "2027-01-01T00:00:00Z",
        is_subscribed: true,
      }),
    );
    expect(await createTorboxProvider(KEY, { selectFile }).test()).toEqual({
      ok: true,
      detail: "pro plan, expires 2027-01-01",
    });
  });

  it("reports a bad key", async () => {
    mockFetch(() => json({ success: false, error: "AUTH_ERROR", detail: "Unauthorized" }, 401));
    expect(await createTorboxProvider(KEY, { selectFile }).test()).toEqual({
      ok: false,
      detail: "TorBox rejected the API key (HTTP 401): AUTH_ERROR - Unauthorized",
    });
  });
});
