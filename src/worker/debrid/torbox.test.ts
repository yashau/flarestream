import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { DebridFile, PlayTarget } from "../core/types.ts";
import {
  json,
  memoryKv,
  mockFetch,
  notFound,
  type RecordedRequest,
} from "../sources/fetch-mock.ts";
import { clearBudgetMemory } from "./budget.ts";
import { DebridError } from "./common.ts";
import {
  createTorboxProvider,
  TORBOX_LINK_TTL_SECONDS,
  TORBOX_NEGATIVE_TTL_SECONDS,
} from "./torbox.ts";

beforeEach(() => {
  clearBudgetMemory();
});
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

const ok = <T>(data: T, detail = "ok") => json({ success: true, error: null, detail, data });
const tbError = (error: string, status: number, detail = "nope") =>
  json({ success: false, error, detail, data: null }, status);

/** mylist torrent in the documented shape (progress 0..1, names include the root folder). */
const torrent = (over: Record<string, unknown> = {}) => ({
  id: 42,
  hash: H1,
  download_state: "cached",
  active: false,
  download_finished: true,
  download_present: true,
  progress: 1,
  files: [
    { id: 5, name: "Show.S01/Show.S01E01.mkv", short_name: "Show.S01E01.mkv", size: 100 },
    { id: 9, name: "Show.S01/Show.S01E02.mkv", short_name: "Show.S01E02.mkv", size: 110 },
    { id: 11, name: "Show.S01/info.nfo", short_name: "info.nfo", size: 1 },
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

type Routes = Record<string, (req: RecordedRequest) => Response>;
function route(handlers: Routes) {
  return (req: RecordedRequest) => {
    const h = handlers[`${req.method} ${req.url.pathname}`];
    return h ? h(req) : notFound(req);
  };
}
const MYLIST = "GET /v1/api/torrents/mylist";
const QUEUED = "GET /v1/api/queued/getqueued";
const CREATE = "POST /v1/api/torrents/createtorrent";
const REQUESTDL = "GET /v1/api/torrents/requestdl";
const CHECK = "POST /v1/api/torrents/checkcached";
const ME = "GET /v1/api/user/me";
const form = (req: RecordedRequest | undefined) => new URLSearchParams(req?.body ?? "");
const creates = (calls: RecordedRequest[]) =>
  calls.filter((c) => c.url.pathname.endsWith("/createtorrent"));

describe("TorBox availability", () => {
  const hashes = Array.from({ length: 1200 }, (_, i) => i.toString(16).padStart(40, "0"));

  it("POSTs chunks of 500 with format=list + list_files and strips root folders", async () => {
    const calls = mockFetch(
      route({
        [CHECK]: (req) => {
          const first = (JSON.parse(req.body ?? "{}") as { hashes: string[] }).hashes[0] as string;
          return ok([
            {
              name: "Pack",
              size: 10,
              hash: first,
              files: [{ name: "Pack/Season 1/a.mkv", size: 10 }],
            },
          ]);
        },
      }),
    );
    const res = await createTorboxProvider(KEY, { selectFile }).checkAvailability([
      ...hashes,
      "not-a-hash",
    ]);
    // the chunks are checked in parallel, so they may go out in any order: compare each
    // chunk by its first hash and length
    const chunks = calls.map((c) => {
      const sent = (JSON.parse(c.body ?? "{}") as { hashes: string[] }).hashes;
      return `${sent[0]}:${sent.length}`;
    });
    expect(chunks).toHaveLength(3);
    expect(new Set(chunks)).toEqual(
      new Set([`${hashes[0]}:500`, `${hashes[500]}:500`, `${hashes[1000]}:200`]),
    );
    for (const c of calls) {
      expect(c.url.searchParams.get("format")).toBe("list");
      expect(c.url.searchParams.get("list_files")).toBe("true");
      expect(c.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    }
    expect(res.get(hashes[0] as string)).toEqual({
      cached: true,
      files: [{ id: "0", name: "Season 1/a.mkv", sizeBytes: 10 }],
    });
    expect(res.get(hashes[1] as string)).toEqual({ cached: false });
    expect(res.get(hashes[500] as string)?.cached).toBe(true);
    expect(res.get("not-a-hash")).toEqual({ cached: null });
  });

  it("a failed chunk means unknown (null) for its hashes only, and is not cached", async () => {
    const kv = memoryKv();
    const calls = mockFetch(
      route({
        [CHECK]: (req) => {
          const body = JSON.parse(req.body ?? "{}") as { hashes: string[] };
          return body.hashes.includes(hashes[0] as string)
            ? tbError("DATABASE_ERROR", 400)
            : ok([]);
        },
      }),
    );
    const tb = createTorboxProvider(KEY, { selectFile, cache: kv });
    const res = await tb.checkAvailability(hashes.slice(0, 600));
    expect(res.get(hashes[0] as string)).toEqual({ cached: null });
    expect(res.get(hashes[499] as string)).toEqual({ cached: null });
    expect(res.get(hashes[500] as string)).toEqual({ cached: false });
    expect(kv.store.size).toBe(0);
    await tb.checkAvailability(hashes.slice(0, 600));
    expect(calls).toHaveLength(4);
  });

  it("caches a complete answer in KV: 30 minutes when all cached, a minute with a miss", async () => {
    const kv = memoryKv();
    const put = vi.spyOn(kv, "put");
    const calls = mockFetch(route({ [CHECK]: () => ok([{ hash: H1, files: [] }]) }));
    const tb = createTorboxProvider(KEY, { selectFile, cache: kv });
    await tb.checkAvailability([H1, H2]);
    const again = await tb.checkAvailability([H2.toUpperCase(), H1]);
    expect(calls).toHaveLength(1);
    expect(again.get(H1)).toEqual({ cached: true, files: [] });
    expect(again.get(H2.toUpperCase())).toEqual({ cached: false });
    // a "not cached" answer may turn: the next refresh after a minute asks again
    expect(put.mock.calls[0]?.[2]).toEqual({ expirationTtl: TORBOX_NEGATIVE_TTL_SECONDS });
    expect(TORBOX_NEGATIVE_TTL_SECONDS).toBe(60);
    await tb.checkAvailability([H1]);
    expect(put.mock.calls[1]?.[2]).toEqual({ expirationTtl: 1800 });
  });

  it("throws on a rejected key (nothing will work), without the key in the message", async () => {
    mockFetch(() => tbError("BAD_TOKEN", 403, "Invalid token."));
    const err = (await createTorboxProvider(KEY, { selectFile })
      .checkAvailability([H1])
      .catch((e: unknown) => e)) as Error;
    expect(err.message).toBe("TorBox rejected the API key (HTTP 403): BAD_TOKEN - Invalid token.");
    expect(err.message).not.toContain(KEY);
  });

  it("throws on a plan that doesn't allow it (expired subscription)", async () => {
    mockFetch(() => tbError("PLAN_RESTRICTED_FEATURE", 403, "Upgrade your plan."));
    const err = (await createTorboxProvider(KEY, { selectFile })
      .checkAvailability([H1])
      .catch((e: unknown) => e)) as DebridError;
    expect(err).toBeInstanceOf(DebridError);
    expect(err.code).toBe("subscription");
  });

  it("throws when every chunk failed (TorBox down), so the caller can say so", async () => {
    mockFetch(() => json({ detail: "Service Unavailable" }, 503));
    const err = (await createTorboxProvider(KEY, { selectFile, timeoutMs: 50 })
      .checkAvailability([H1, H2])
      .catch((e: unknown) => e)) as DebridError;
    expect(err).toBeInstanceOf(DebridError);
    expect(err.code).toBe("network");
    expect(err.message).toBe("TorBox is unavailable (HTTP 503)");
  });
});

describe("TorBox resolve: links", () => {
  it("reuses an existing torrent and requests a link with the viewer IP, never a permalink", async () => {
    const kv = memoryKv();
    const put = vi.spyOn(kv, "put");
    const calls = mockFetch(
      route({
        [MYLIST]: () => ok([torrent({ hash: H2, id: 7 }), torrent()]),
        [REQUESTDL]: () => ok("https://cdn.torbox.example/dl/abc"),
      }),
    );
    const tb = createTorboxProvider(KEY, { selectFile, cache: kv });
    expect(await tb.resolve(target({ clientIp: "203.0.113.9" }))).toEqual({
      status: "ok",
      url: "https://cdn.torbox.example/dl/abc",
      filename: "Show.S01E02.mkv",
    });
    const dl = calls.find((c) => c.url.pathname.endsWith("/requestdl"));
    expect(dl?.url.searchParams.get("token")).toBe(KEY);
    expect(dl?.url.searchParams.get("torrent_id")).toBe("42");
    expect(dl?.url.searchParams.get("file_id")).toBe("9");
    expect(dl?.url.searchParams.get("redirect")).toBe("false");
    expect(dl?.url.searchParams.get("user_ip")).toBe("203.0.113.9");
    expect(mylistBypass(calls)).toBe(true);
    expect(creates(calls)).toHaveLength(0);

    // link cache: hashed key + info hash + file selector + viewer IP, TTL 2.5 h
    const keys = [...kv.store.keys()];
    expect(keys).toEqual([
      expect.stringMatching(new RegExp(`^dl:v2:torbox:[0-9a-f]{32}:${H1}:s1e2:203\\.0\\.113\\.9$`)),
    ]);
    expect(keys.join()).not.toContain(KEY);
    expect(put).toHaveBeenCalledWith(expect.any(String), expect.any(String), {
      expirationTtl: TORBOX_LINK_TTL_SECONDS,
    });
    expect(TORBOX_LINK_TTL_SECONDS).toBeLessThanOrEqual(2.5 * 3600);
    const before = calls.length;
    await tb.resolve(target({ clientIp: "203.0.113.9" }));
    expect(calls.length).toBe(before);
    // another viewer never gets that link
    await tb.resolve(target({ clientIp: "198.51.100.7" }));
    expect(calls.length).toBeGreaterThan(before);
  });

  it("omits user_ip without a viewer IP and hands out TorBox's token-signed link", async () => {
    const link = `https://store-1.cdn.torbox.example/dl/abc?token=${KEY}&file=E02.mkv`;
    const calls = mockFetch(
      route({
        [MYLIST]: () => ok([torrent()]),
        [REQUESTDL]: () => ok(link),
      }),
    );
    const res = await createTorboxProvider(KEY, { selectFile }).resolve(target());
    expect(res).toEqual({ status: "ok", url: link, filename: "Show.S01E02.mkv" });
    expect(
      calls.find((c) => c.url.pathname.endsWith("/requestdl"))?.url.searchParams.has("user_ip"),
    ).toBe(false);
  });

  it("an account with no torrents and nothing queued (ITEM_NOT_FOUND) still plays", async () => {
    // TorBox documents an empty list as error ITEM_NOT_FOUND + data null, as HTTP 404 with
    // success true; accept the 200 form too
    const notFound404 = () =>
      json(
        { success: true, error: "ITEM_NOT_FOUND", detail: "No torrents found.", data: null },
        404,
      );
    const notFound200 = () =>
      json({ success: true, error: "ITEM_NOT_FOUND", detail: "No queued downloads found." });
    for (const [list, queued] of [
      [notFound404, notFound404],
      [notFound200, notFound200],
    ]) {
      const calls = mockFetch(
        route({
          [MYLIST]: (req) =>
            req.url.searchParams.has("id") ? ok(torrent({ id: 77 })) : (list as () => Response)(),
          [QUEUED]: queued as () => Response,
          [CREATE]: () => ok({ hash: H1, torrent_id: 77, auth_id: "x" }),
          [REQUESTDL]: (req) => ok(`https://cdn.example/${req.url.searchParams.get("file_id")}`),
        }),
      );
      expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toEqual({
        status: "ok",
        url: "https://cdn.example/9",
        filename: "Show.S01E02.mkv",
        added: "77",
      });
      expect(creates(calls)).toHaveLength(1);
    }
  });

  it("scans mylist without files, then reads only the matching torrent by id for its files", async () => {
    const calls = mockFetch(
      route({
        [MYLIST]: (req) =>
          req.url.searchParams.get("id") === "42"
            ? ok(torrent())
            : ok([torrent({ hash: H2, id: 7, files: null }), torrent({ files: null })]),
        [REQUESTDL]: (req) => ok(`https://cdn.example/${req.url.searchParams.get("file_id")}`),
      }),
    );
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toEqual({
      status: "ok",
      url: "https://cdn.example/9",
      filename: "Show.S01E02.mkv",
    });
    const lists = calls.filter((c) => c.url.pathname.endsWith("/mylist"));
    expect(lists.map((c) => c.url.searchParams.get("id"))).toEqual([null, "42"]);
    expect(lists[0]?.url.searchParams.get("files")).toBe("false");
    expect(mylistBypass(calls)).toBe(true);
  });

  it("finds a torrent already in the account under one of its alternative hashes", async () => {
    const calls = mockFetch(
      route({
        [MYLIST]: () => ok([torrent({ hash: H2, alternative_hashes: [H1.toUpperCase()] })]),
        [REQUESTDL]: () => ok("https://cdn.example/x"),
      }),
    );
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toMatchObject({
      status: "ok",
    });
    expect(creates(calls)).toHaveLength(0);
  });

  it("a created torrent not listed yet (ITEM_NOT_FOUND by id) is still downloading", async () => {
    mockFetch(
      route({
        [MYLIST]: (req) =>
          req.url.searchParams.has("id")
            ? json(
                { success: true, error: "ITEM_NOT_FOUND", detail: "Not found.", data: null },
                404,
              )
            : ok([]),
        [QUEUED]: () => ok([]),
        [CREATE]: () => ok({ hash: H1, torrent_id: 77, auth_id: "x" }),
      }),
    );
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toEqual({
      status: "downloading",
      progress: null,
      added: "77",
    });
  });

  it("a response body that times out mid-read is a timeout, not an unexpected error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"success":true,"data":['));
            init.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
          },
        });
        return new Response(body, { status: 200 });
      }),
    );
    const res = await createTorboxProvider(KEY, { selectFile, timeoutMs: 20 }).resolve(target());
    expect(res).toEqual({
      status: "error",
      message: "TorBox did not respond (timeout)",
      code: "network",
    });
  });

  it("keeps the kind and redacted text of an unexpected error, and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mockFetch(route({ [MYLIST]: () => ok([torrent()]) }));
    const broken = vi.fn((): DebridFile | null => {
      throw new TypeError(`cannot read 'name' of undefined (key ${KEY})`);
    });
    const res = await createTorboxProvider(KEY, { selectFile: broken }).resolve(target());
    const message =
      "TorBox: unexpected error (TypeError: cannot read 'name' of undefined (key ***))";
    expect(res).toEqual({ status: "error", message, code: "provider" });
    expect(log).toHaveBeenCalledWith(message);
    expect(JSON.stringify(log.mock.calls)).not.toContain(KEY);
    log.mockRestore();
  });

  it("maps a file hint from checkcached order to TorBox's own file ids by name/size", async () => {
    // checkcached lists E02 first, E01 second; TorBox's ids are 9 and 5
    const calls = mockFetch(
      route({
        [MYLIST]: () => ok([torrent()]),
        [CHECK]: () =>
          ok([
            {
              hash: H1,
              files: [
                { name: "Show.S01/Show.S01E02.mkv", size: 110 },
                { name: "Show.S01/Show.S01E01.mkv", size: 100 },
                { name: "Show.S01/info.nfo", size: 1 },
              ],
            },
          ]),
        [REQUESTDL]: (req) => ok(`https://cdn.example/${req.url.searchParams.get("file_id")}`),
      }),
    );
    const tb = createTorboxProvider(KEY, { selectFile });
    expect(await tb.resolve(target({ fileId: "1" }))).toMatchObject({
      url: "https://cdn.example/5",
    });
    expect(await tb.resolve(target({ fileId: "0" }))).toMatchObject({
      url: "https://cdn.example/9",
    });
    // a non-video or unknown hint falls back to the engine's choice (E02 → id 9)
    expect(await tb.resolve(target({ fileId: "2" }))).toMatchObject({
      url: "https://cdn.example/9",
    });
    expect(await tb.resolve(target({ fileId: "77" }))).toMatchObject({
      url: "https://cdn.example/9",
    });
    expect(calls.some((c) => c.url.searchParams.get("file_id") === "1")).toBe(false);
  });
});

function mylistBypass(calls: RecordedRequest[]): boolean {
  const lists = calls.filter((c) => c.url.pathname.endsWith("/mylist"));
  return lists.length > 0 && lists.every((c) => c.url.searchParams.get("bypass_cache") === "true");
}

describe("TorBox resolve: adding", () => {
  it("adds cached-only (multipart, add_only_if_cached, no seeding, no zip) after checking lists", async () => {
    const calls = mockFetch(
      route({
        [MYLIST]: (req) =>
          req.url.searchParams.get("id") === "43" ? ok(torrent({ id: 43 })) : ok([]),
        [QUEUED]: () => ok([{ id: 1, hash: H2 }]),
        [CREATE]: () =>
          ok(
            { torrent_id: 43, hash: H1, auth_id: "x" },
            "Found Cached Torrent. Using Cached Torrent.",
          ),
        [REQUESTDL]: () => ok("https://cdn.example/new"),
      }),
    );
    const res = await createTorboxProvider(KEY, { selectFile }).resolve(
      target({ title: "Show S01" }),
    );
    expect(res).toMatchObject({ status: "ok", url: "https://cdn.example/new" });
    const queued = calls.find((c) => c.url.pathname.endsWith("/getqueued"));
    expect(queued?.url.searchParams.get("type")).toBe("torrent");
    expect(queued?.url.searchParams.get("bypass_cache")).toBe("true");
    const [create] = creates(calls);
    expect(create?.contentType).toBe("multipart/form-data");
    expect(Object.fromEntries(form(create))).toEqual({
      magnet: `magnet:?xt=urn:btih:${H1}&dn=Show%20S01`,
      seed: "3",
      allow_zip: "false",
      add_only_if_cached: "true",
    });
    expect(mylistBypass(calls)).toBe(true);
  });

  it("already queued, or created as queued: downloading without progress", async () => {
    let calls = mockFetch(
      route({ [MYLIST]: () => ok([]), [QUEUED]: () => ok([{ id: 3, hash: H1 }]) }),
    );
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toEqual({
      status: "downloading",
      progress: null,
    });
    expect(creates(calls)).toHaveLength(0);

    calls = mockFetch(
      route({
        [MYLIST]: () => ok([]),
        [QUEUED]: () => ok([]),
        [CREATE]: () => ok({ torrent_id: 0, queued_id: 9 }),
      }),
    );
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toEqual({
      status: "downloading",
      progress: null,
    });
  });

  it("re-reads mylist after DUPLICATE_ITEM / DIFF_ISSUE races", async () => {
    for (const code of ["DUPLICATE_ITEM", "DIFF_ISSUE"]) {
      let listed = 0;
      mockFetch(
        route({
          [MYLIST]: () => ok(listed++ === 0 ? [] : [torrent()]),
          [QUEUED]: () => ok([]),
          [CREATE]: () => tbError(code, code === "DUPLICATE_ITEM" ? 409 : 400),
          [REQUESTDL]: () => ok("https://cdn.example/raced"),
        }),
      );
      const res = await createTorboxProvider(KEY, { selectFile }).resolve(target());
      expect(res).toMatchObject({ status: "ok", url: "https://cdn.example/raced" });
      // someone else added it: not recorded as FlareStream's (library clean-up)
      expect(res).not.toHaveProperty("added");
    }
  });

  it("not cached + cached-only playback: refuses without spending the uncached budget", async () => {
    const calls = mockFetch(
      route({
        [MYLIST]: () => ok([]),
        [QUEUED]: () => ok([]),
        [CREATE]: () => tbError("DOWNLOAD_NOT_CACHED", 404, "Not cached."),
      }),
    );
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toEqual({
      status: "error",
      message: "Not cached on TorBox",
      code: "not_cached",
    });
    expect(creates(calls)).toHaveLength(1);
  });

  it("not cached + allowUncached: checks free slots, spends budget, adds for real", async () => {
    const kv = memoryKv();
    const calls = mockFetch(
      route({
        [MYLIST]: (req) =>
          req.url.searchParams.get("id") === "44"
            ? ok(
                torrent({
                  id: 44,
                  download_state: "downloading",
                  download_finished: false,
                  download_present: false,
                  progress: 0.25,
                }),
              )
            : ok([torrent({ hash: H2, id: 1, download_state: "downloading", active: true })]),
        [QUEUED]: () => ok([]),
        [ME]: () => ok({ plan: 1, additional_concurrent_slots: 0 }),
        [CREATE]: (req) =>
          form(req).get("add_only_if_cached") === "true"
            ? tbError("DOWNLOAD_NOT_CACHED", 404)
            : ok({ torrent_id: 44, hash: H1 }),
      }),
    );
    const res = await createTorboxProvider(KEY, { selectFile, cache: kv }).resolve(
      target({ allowUncached: true }),
    );
    // queued: this resolve started the download (the play route counts it per person)
    expect(res).toEqual({ status: "downloading", progress: 25, queued: true, added: "44" });
    const [first, second] = creates(calls);
    expect(form(first).get("add_only_if_cached")).toBe("true");
    expect(form(second).has("add_only_if_cached")).toBe(false);
    expect(form(second).has("as_queued")).toBe(false);
    const budgetKey = [...kv.store.keys()].find((k) => k.startsWith("budget:v1:uncached:"));
    expect(JSON.parse(kv.store.get(budgetKey ?? "") ?? "[]")).toHaveLength(1);
  });

  it("marks an uncached add as queued even without a torrent id; existing downloads are not", async () => {
    mockFetch(
      route({
        [MYLIST]: () => ok([]),
        [QUEUED]: () => ok([]),
        [ME]: () => ok({ plan: 2 }),
        [CREATE]: (req) =>
          form(req).get("add_only_if_cached") === "true"
            ? tbError("DOWNLOAD_NOT_CACHED", 404)
            : ok({ torrent_id: 0, queued_id: 9 }),
      }),
    );
    expect(
      await createTorboxProvider(KEY, { selectFile }).resolve(target({ allowUncached: true })),
    ).toEqual({ status: "downloading", progress: null, queued: true });

    mockFetch(
      route({
        [MYLIST]: () => ok([torrent({ download_finished: false, progress: 0.5 })]),
        [QUEUED]: () => ok([]),
      }),
    );
    expect(
      await createTorboxProvider(KEY, { selectFile }).resolve(target({ allowUncached: true })),
    ).toEqual({ status: "downloading", progress: 50 });
  });

  it("refuses an uncached add when every plan slot is busy, or TorBox says ACTIVE_LIMIT", async () => {
    let calls = mockFetch(
      route({
        [MYLIST]: () =>
          ok([
            torrent({ hash: H2, id: 1, download_state: "stalled (no seeds)", active: undefined }),
          ]),
        [QUEUED]: () => ok([]),
        [ME]: () => ok({ plan: 0 }),
        [CREATE]: () => tbError("DOWNLOAD_NOT_CACHED", 404),
      }),
    );
    expect(
      await createTorboxProvider(KEY, { selectFile }).resolve(target({ allowUncached: true })),
    ).toEqual({
      status: "error",
      message:
        "All TorBox download slots are busy (1 on this plan); try a cached release or wait for a download to finish",
      code: "no_slot",
    });
    expect(creates(calls)).toHaveLength(1);

    calls = mockFetch(
      route({
        [MYLIST]: () => ok([]),
        [QUEUED]: () => ok([]),
        [ME]: () => ok({ plan: 2 }),
        [CREATE]: (req) =>
          form(req).get("add_only_if_cached") === "true"
            ? tbError("DOWNLOAD_NOT_CACHED", 404)
            : tbError("ACTIVE_LIMIT", 429, "Active limit reached."),
      }),
    );
    expect(
      await createTorboxProvider(KEY, { selectFile }).resolve(target({ allowUncached: true })),
    ).toMatchObject({
      status: "error",
      code: "no_slot",
      message: expect.stringContaining("slots are busy"),
    });
  });

  it("refuses once the hourly uncached budget is used up", async () => {
    const kv = memoryKv();
    const now = Date.parse("2026-12-10T12:00:00Z");
    const tb = createTorboxProvider(KEY, { selectFile, cache: kv, now: () => now });
    const calls = mockFetch(
      route({
        [MYLIST]: (req) =>
          req.url.searchParams.get("id") ? ok(torrent({ download_finished: false })) : ok([]),
        [QUEUED]: () => ok([]),
        [ME]: () => ok({ plan: 2, additional_concurrent_slots: 5 }),
        [CREATE]: (req) =>
          form(req).get("add_only_if_cached") === "true"
            ? tbError("DOWNLOAD_NOT_CACHED", 404)
            : ok({ torrent_id: 50 }),
      }),
    );
    for (let i = 0; i < 60; i++) {
      expect((await tb.resolve(target({ allowUncached: true, episode: i + 1 }))).status).toBe(
        "downloading",
      );
    }
    expect(await tb.resolve(target({ allowUncached: true, episode: 99 }))).toEqual({
      status: "error",
      message: "TorBox uncached-add limit reached (60/hour for this account)",
      code: "uncached_limit",
    });
    const realAdds = creates(calls).filter((c) => !form(c).has("add_only_if_cached"));
    expect(realAdds).toHaveLength(60);
  });
});

describe("TorBox resolve: states and errors", () => {
  it("reports downloading progress (percent) until finished AND present", async () => {
    mockFetch(
      route({
        [MYLIST]: () =>
          ok([
            torrent({
              download_state: "completed",
              download_finished: true,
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
  });

  it("maps failures, rate limits, missing files and bad keys", async () => {
    mockFetch(route({ [MYLIST]: () => ok([torrent({ download_state: "failed (no seeds)" })]) }));
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toEqual({
      status: "error",
      message: "TorBox could not download this torrent (failed (no seeds))",
      code: "failed",
    });

    mockFetch(route({ [MYLIST]: () => ok([torrent({ download_state: "missingFiles" })]) }));
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toMatchObject({
      code: "failed",
    });

    mockFetch(route({ [MYLIST]: () => ok([torrent()]) }));
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target({ episode: 9 }))).toEqual(
      {
        status: "error",
        message: "No playable file found in this torrent",
        code: "no_file",
      },
    );

    mockFetch(() =>
      json({ success: false, error: "RATE_LIMIT_EXCEEDED", detail: "300 per 1 minute" }, 429, {
        "retry-after": "60",
      }),
    );
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toEqual({
      status: "error",
      message: "TorBox rate limit reached (retry in 60s): RATE_LIMIT_EXCEEDED - 300 per 1 minute",
      code: "rate_limited",
    });

    // HTTP 200 with an error envelope
    mockFetch(() => json({ success: false, error: "BAD_TOKEN", detail: "bad" }));
    expect(await createTorboxProvider(KEY, { selectFile }).resolve(target())).toEqual({
      status: "error",
      message: "TorBox rejected the API key: BAD_TOKEN - bad",
      code: "auth",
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
