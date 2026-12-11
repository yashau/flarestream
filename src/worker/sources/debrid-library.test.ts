import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { DebridError } from "../debrid/common.ts";
import { HttpError } from "../lib/http.ts";
import { libraryCacheKey, loadLibrary, titleMatches, videoFacts } from "./debrid-library.ts";
import { json, mockFetch } from "./fetch-mock.ts";
import { SOURCE_FACTORIES } from "./registry.ts";
import { SERIES_META, SERIES_REQ, spec, testSourceCtx } from "./test-ctx.ts";

const H1 = "0123456789abcdef0123456789abcdef01234567";
const H2 = "89abcdef0123456789abcdef0123456789abcdef";
const H3 = "fedcba9876543210fedcba9876543210fedcba98";
const KEY = "lib-key-0123456789";

afterEach(() => {
  vi.unstubAllGlobals();
});

const make = (
  debrid: { provider: "torbox" | "realdebrid"; apiKey: string } | null,
  ctx?: ReturnType<typeof testSourceCtx>["ctx"],
) =>
  SOURCE_FACTORIES["debrid-library"](
    spec({ kind: "debrid-library", name: "Library" }),
    ctx ?? testSourceCtx({ debrid }).ctx,
  );

describe("debrid library source", () => {
  it("offers finished TorBox items whose name matches the title (cached briefly)", async () => {
    const calls = mockFetch(() =>
      json({
        success: true,
        data: [
          {
            hash: H1,
            name: "Breaking.Bad.S01.1080p.BluRay",
            size: 9,
            download_finished: true,
            download_present: true,
          },
          {
            hash: H2,
            name: "Breaking.Bad.S02E01.720p",
            size: 1,
            download_finished: false,
            download_present: false,
          },
          {
            hash: H3,
            name: "Better.Call.Saul.S01E01",
            size: 1,
            download_finished: true,
            download_present: true,
          },
        ],
      }),
    );
    const { ctx, kv } = testSourceCtx({ debrid: { provider: "torbox", apiKey: KEY } });
    const out = await make(null, ctx).search(SERIES_META, SERIES_REQ, AbortSignal.timeout(5000));
    expect(out).toEqual([
      {
        infoHash: H1,
        title: "Breaking.Bad.S01.1080p.BluRay",
        sizeBytes: 9,
        seeders: null,
        origin: "library",
        magnet: null,
        downloadUrl: null,
      },
    ]);
    expect(calls[0]?.url.href).toBe("https://api.torbox.app/v1/api/torrents/mylist");
    expect(calls[0]?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect([...kv.store.keys()].some((k) => k.startsWith("src:library:torbox:"))).toBe(true);
    expect([...kv.store.keys()].join()).not.toContain(KEY);
    await make(null, ctx).search(SERIES_META, SERIES_REQ, AbortSignal.timeout(5000));
    expect(calls).toHaveLength(1);
  });

  it("prepared, reads the listing before the meta, once; the search then reuses it", async () => {
    let answer: () => void = () => {};
    const listed = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const calls = mockFetch(async () => {
      await listed;
      return json({
        success: true,
        data: [
          {
            hash: H1,
            name: "Breaking.Bad.S01.1080p.BluRay",
            size: 9,
            download_finished: true,
            download_present: true,
          },
        ],
      });
    });
    const { ctx } = testSourceCtx({
      debrid: { provider: "torbox", apiKey: KEY },
      libraryHashes: new Set(),
    });
    const source = make(null, ctx);
    const prepared = source.prepare?.(SERIES_REQ);
    // the listing is asked for at once, before any meta exists
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const searched = source.search(SERIES_META, SERIES_REQ, AbortSignal.timeout(5000));
    answer();
    await prepared;
    expect((await searched).map((r) => r.infoHash)).toEqual([H1]);
    expect(calls).toHaveLength(1);
    expect([...(ctx.libraryHashes ?? [])]).toEqual([H1]);
  });

  it("reports every finished hash of the account, also from the cached listing", async () => {
    const calls = mockFetch(() =>
      json({
        success: true,
        data: [
          {
            hash: H1,
            name: "Breaking.Bad.S01E02",
            download_finished: true,
            download_present: true,
          },
          { hash: H2, name: "Breaking.Bad.S01E03", download_finished: false },
          // no title match, still in the account
          { hash: H3, name: "bb-s01e02.mkv", download_finished: true, download_present: true },
        ],
      }),
    );
    const debrid = { provider: "torbox" as const, apiKey: KEY };
    const first = testSourceCtx({ debrid, libraryHashes: new Set() });
    await make(null, first.ctx).search(SERIES_META, SERIES_REQ, AbortSignal.timeout(5000));
    expect([...(first.ctx.libraryHashes ?? [])].sort()).toEqual([H1, H3].sort());

    // a second search within LIBRARY_CACHE_S reads the listing from the cache
    const again = { ...first.ctx, libraryHashes: new Set<string>() };
    await make(null, again).search(SERIES_META, SERIES_REQ, AbortSignal.timeout(5000));
    expect(calls).toHaveLength(1);
    expect([...again.libraryHashes].sort()).toEqual([H1, H3].sort());
  });

  it("offers downloaded Real-Debrid torrents", async () => {
    const calls = mockFetch(() =>
      json([
        { hash: H1, filename: "Breaking Bad S01E02 1080p", bytes: 5, status: "downloaded" },
        { hash: H2, filename: "Breaking Bad S01E03", bytes: 5, status: "downloading" },
      ]),
    );
    const out = await make({ provider: "realdebrid", apiKey: KEY }).search(
      SERIES_META,
      SERIES_REQ,
      AbortSignal.timeout(5000),
    );
    expect(out.map((r) => r.infoHash)).toEqual([H1]);
    expect(calls[0]?.url.pathname).toBe("/rest/1.0/torrents");
  });

  it("reports a rejected key or an expired plan as the account's problem", async () => {
    const cases = [
      ["torbox", () => json({ success: false, error: "BAD_TOKEN", detail: "no" }, 401), "auth"],
      ["realdebrid", () => json({ error: "bad_token", error_code: 8 }, 401), "auth"],
      [
        "torbox",
        () => json({ success: false, error: "PLAN_RESTRICTED_FEATURE", detail: "no" }, 403),
        "subscription",
      ],
      [
        "realdebrid",
        () => json({ error: "permission_denied", error_code: 9 }, 403),
        "subscription",
      ],
    ] as const;
    for (const [provider, answer, code] of cases) {
      mockFetch(answer);
      const err = (await make({ provider, apiKey: KEY })
        .search(SERIES_META, SERIES_REQ, AbortSignal.timeout(5000))
        .catch((e: unknown) => e)) as DebridError;
      expect(err, `${provider} ${code}`).toBeInstanceOf(DebridError);
      expect(err.code).toBe(code);
      expect(err.message).not.toContain(KEY);
    }
  });

  it("keeps other library failures as they are", async () => {
    mockFetch(() => json({ error: "nope" }, 404));
    const err = await make({ provider: "realdebrid", apiKey: KEY })
      .search(SERIES_META, SERIES_REQ, AbortSignal.timeout(5000))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).not.toBeInstanceOf(DebridError);
  });

  it("keeps when each torrent was added, and shares the cached listing with loadLibrary", async () => {
    const calls = mockFetch((req) =>
      req.url.hostname === "api.torbox.app"
        ? json({
            success: true,
            data: [
              {
                hash: H1,
                name: "A",
                size: 1,
                created_at: "2026-11-30T10:00:00Z",
                download_finished: true,
                download_present: true,
              },
              {
                hash: H2,
                name: "B",
                created_at: "junk",
                download_finished: true,
                download_present: true,
              },
            ],
          })
        : json([
            {
              hash: H3,
              id: "ABC123",
              filename: "C",
              bytes: 2,
              added: "2026-12-01T08:00:00.000Z",
              status: "downloaded",
            },
          ]),
    );
    const { ctx } = testSourceCtx({ debrid: null });
    const tb = await loadLibrary({ provider: "torbox", apiKey: KEY }, ctx.cache, {});
    expect(tb.map((i) => [i.hash, i.added])).toEqual([
      [H1, "2026-11-30T10:00:00.000Z"],
      [H2, null],
    ]);
    const rd = await loadLibrary({ provider: "realdebrid", apiKey: KEY }, ctx.cache, {});
    expect(rd).toEqual([
      { hash: H3, name: "C", size: 2, added: "2026-12-01T08:00:00.000Z", id: "ABC123" },
    ]);
    // the stream source reads the same cache entry: no third request
    await make(
      { provider: "torbox", apiKey: KEY },
      { ...ctx, debrid: { provider: "torbox", apiKey: KEY } },
    ).search(SERIES_META, SERIES_REQ, AbortSignal.timeout(5000));
    expect(calls).toHaveLength(2);
    expect(await ctx.cache.get(await libraryCacheKey("torbox", KEY))).toEqual(tb);
  });

  it("reads TorBox file lists: video count, largest video, episode names", () => {
    expect(
      videoFacts([
        {
          name: "Show/Show.S01E01.mkv",
          short_name: "Show.S01E01.mkv",
          size: 5,
          mimetype: "video/x-matroska",
        },
        { name: "Show/Show.S01E02.mkv", short_name: "Show.S01E02.mkv", size: 9, mimetype: "" },
        { name: "Show/readme.txt", short_name: "readme.txt", size: 1, mimetype: "text/plain" },
      ]),
    ).toEqual({ videos: 2, largestVideo: "Show.S01E02.mkv", episodic: true });
    expect(
      videoFacts([
        { name: "proxmox-ve_9.2-1.iso", size: 1e9, mimetype: "application/x-iso9660-image" },
      ]),
    ).toEqual({ videos: 0, largestVideo: null, episodic: false });
    expect(videoFacts(undefined)).toEqual({});
  });

  it("a game with intro clips is not a video torrent (Assassins Creed … InsaneRamZes)", () => {
    const MB = 1024 * 1024;
    const game = [
      {
        name: "AC4/setup.exe",
        short_name: "setup.exe",
        size: 5 * MB,
        mimetype: "application/x-msdownload",
      },
      { name: "AC4/fg-01.bin", short_name: "fg-01.bin", size: 4000 * MB, mimetype: "video/mpeg" },
      {
        name: "AC4/fg-02.bin",
        short_name: "fg-02.bin",
        size: 3500 * MB,
        mimetype: "application/octet-stream",
      },
      {
        name: "AC4/Videos/intro.webm",
        short_name: "intro.webm",
        size: 40 * MB,
        mimetype: "video/webm",
      },
      { name: "AC4/Videos/logo.mp4", short_name: "logo.mp4", size: 12 * MB, mimetype: "video/mp4" },
    ];
    expect(videoFacts(game)).toEqual({ videos: 0, largestVideo: null, episodic: false });
    // a film with a big extras folder: the film is the largest file
    const film = [
      { name: "F/Film.2020.mkv", short_name: "Film.2020.mkv", size: 3000 * MB, mimetype: "" },
      { name: "F/extras.rar", short_name: "extras.rar", size: 2000 * MB, mimetype: "" },
    ];
    expect(videoFacts(film)).toMatchObject({ videos: 1, largestVideo: "Film.2020.mkv" });
    // many episodes smaller than one archive, but most of the bytes
    const eps = [
      ...[1, 2, 3, 4].map((e) => ({ name: `S/Show.S01E0${e}.mkv`, size: 400 * MB, mimetype: "" })),
      { name: "S/Show.S01.subs.zip", size: 700 * MB, mimetype: "" },
    ];
    expect(videoFacts(eps)).toMatchObject({ videos: 4, episodic: true });
  });

  it("never offers a torrent with no video file as a stream", async () => {
    mockFetch(() =>
      json({
        success: true,
        data: [
          {
            hash: H1,
            name: "Breaking.Bad.S01.ISO",
            download_finished: true,
            download_present: true,
            files: [{ name: "bb.iso", size: 9, mimetype: "application/x-iso9660-image" }],
          },
          {
            hash: H2,
            name: "Breaking.Bad.S01.1080p",
            download_finished: true,
            download_present: true,
            files: [{ name: "Breaking.Bad.S01E02.mkv", size: 9 }],
          },
        ],
      }),
    );
    const out = await make({ provider: "torbox", apiKey: KEY }).search(
      SERIES_META,
      SERIES_REQ,
      AbortSignal.timeout(5000),
    );
    expect(out.map((r) => r.infoHash)).toEqual([H2]);
  });

  it("returns nothing without a debrid account", async () => {
    const calls = mockFetch(() => json([]));
    expect(await make(null).search(SERIES_META, SERIES_REQ, AbortSignal.timeout(5000))).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("pre-matches by whole words of the title or an alias", () => {
    expect(titleMatches("Breaking.Bad.S01E02", SERIES_META)).toBe(true);
    expect(titleMatches("Breaking Bad Remastered S01", SERIES_META)).toBe(true);
    expect(titleMatches("Breaking.Badly.S01", SERIES_META)).toBe(false);
  });
});
