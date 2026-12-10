import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { DebridFile, PlayTarget, UsenetPlayTarget } from "../core/types.ts";
import { episodeReq, showMeta } from "../engine/testing.ts";
import {
  json,
  memoryKv,
  mockFetch,
  notFound,
  type RecordedRequest,
} from "../sources/fetch-mock.ts";
import { createTorboxUsenet, isTorboxNzb, mapNzb, usenetSearchPath } from "./torbox-usenet.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const KEY = "torbox-secret-key-0001";
const U1 = "0e4aeffbe9ddd9c97ab571e103343166";
const NZB = `https://search-api.torbox.app/usenet/download/0/${U1}`;
const selectFile = (files: DebridFile[], t: PlayTarget): DebridFile | null => {
  const tag = `S${String(t.season).padStart(2, "0")}E${String(t.episode).padStart(2, "0")}`;
  return files.find((f) => f.name.includes(tag)) ?? null;
};
const ok = <T>(data: T) => json({ success: true, error: null, detail: "ok", data });
const tbError = (error: string, status: number) =>
  json({ success: false, error, detail: "nope", data: null }, status);

type Routes = Record<string, (req: RecordedRequest) => Response>;
const route = (handlers: Routes) => (req: RecordedRequest) => {
  const h = handlers[`${req.method} ${req.url.hostname}${req.url.pathname}`];
  return h ? h(req) : notFound(req);
};
const API = "api.torbox.app/v1/api";
const ME = `GET ${API}/user/me`;
const MYLIST = `GET ${API}/usenet/mylist`;
const CREATE = `POST ${API}/usenet/createusenetdownload`;
const REQUESTDL = `GET ${API}/usenet/requestdl`;
const CHECK = `POST ${API}/usenet/checkcached`;

const item = (over: Record<string, unknown> = {}) => ({
  id: 77,
  hash: U1,
  download_state: "completed",
  download_finished: true,
  download_present: true,
  progress: 1,
  files: [
    { id: 3, name: "Show.S01/Show.S01E01.mkv", short_name: "Show.S01E01.mkv", size: 100 },
    { id: 4, name: "Show.S01/Show.S01E02.mkv", short_name: "Show.S01E02.mkv", size: 110 },
  ],
  ...over,
});

const target = (over: Partial<UsenetPlayTarget> = {}): UsenetPlayTarget => ({
  infoHash: U1,
  nzb: NZB,
  type: "series",
  season: 1,
  episode: 2,
  clientIp: "203.0.113.7",
  ...over,
});

describe("TorBox Usenet: Pro detection", () => {
  it("is enabled only on the Pro plan, and remembers the plan", async () => {
    const kv = memoryKv();
    const calls = mockFetch(route({ [ME]: () => ok({ plan: 2 }) }));
    const u = createTorboxUsenet(KEY, { selectFile, cache: kv });
    expect(await u.enabled()).toBe(true);
    expect(await u.enabled()).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("is off for other plans and when the account can't be read", async () => {
    const kv = memoryKv();
    for (const plan of [0, 1, 3]) {
      kv.store.clear();
      mockFetch(route({ [ME]: () => ok({ plan }) }));
      const u = createTorboxUsenet(KEY, { selectFile, cache: kv });
      expect(await u.enabled()).toBe(false);
      // and from the remembered plan
      expect(await u.enabled()).toBe(false);
    }
    mockFetch(route({ [ME]: () => tbError("BAD_TOKEN", 401) }));
    expect(await createTorboxUsenet(KEY, { selectFile }).enabled()).toBe(false);
  });
});

describe("TorBox Usenet: search", () => {
  it("asks TorBox's own engines only, by IMDb id with season/episode", () => {
    const path = usenetSearchPath(showMeta, episodeReq(1, 2)) ?? "";
    const u = new URL(`https://x${path}`);
    expect(u.pathname).toBe("/usenet/imdb:tt0903747");
    expect(u.searchParams.get("search_user_engines")).toBe("false");
    expect(u.searchParams.get("season")).toBe("1");
    expect(u.searchParams.get("episode")).toBe("2");
  });

  it("maps NZBs, keeping only TorBox-hosted links and valid hashes", async () => {
    const calls = mockFetch(
      route({
        "GET search-api.torbox.app/usenet/imdb:tt0903747": () =>
          ok({
            nzbs: [
              {
                hash: U1,
                raw_title: "Show.S01E02.1080p.WEB-DL",
                size: "2000",
                nzb: NZB,
                age: "3d",
              },
              { hash: U1, raw_title: "dupe", size: "1", nzb: NZB },
              { hash: "f".repeat(32), raw_title: "Other", nzb: "https://evil.example/x.nzb" },
              { hash: "zz", raw_title: "Bad hash", nzb: NZB },
            ],
          }),
      }),
    );
    const u = createTorboxUsenet(KEY, { selectFile });
    expect(await u.search(showMeta, episodeReq(1, 2))).toEqual([
      { hash: U1, title: "Show.S01E02.1080p.WEB-DL", sizeBytes: 2000, nzb: NZB, age: "3d" },
    ]);
    expect(calls[0]?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
  });

  it("accepts only https links on TorBox's search host", () => {
    expect(isTorboxNzb(NZB)).toBe(true);
    expect(isTorboxNzb(NZB.replace("https:", "http:"))).toBe(false);
    expect(isTorboxNzb("https://search-api.torbox.app.evil.example/x")).toBe(false);
    expect(mapNzb({ hash: U1, raw_title: "x", nzb: "not a url" })).toBeNull();
  });

  it("lists the files of cached hashes only", async () => {
    const calls = mockFetch(
      route({ [CHECK]: () => ok([{ hash: U1.toUpperCase(), files: item().files }]) }),
    );
    const u = createTorboxUsenet(KEY, { selectFile });
    const out = await u.checkCached([U1, "1".repeat(32)]);
    expect([...out.keys()]).toEqual([U1]);
    expect(out.get(U1)?.[1]).toEqual({ id: "4", name: "Show.S01E02.mkv", sizeBytes: 110 });
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ hashes: [U1, "1".repeat(32)] });
  });
});

describe("TorBox Usenet: resolve", () => {
  it("plays the episode file of an item already in the account", async () => {
    const calls = mockFetch(
      route({
        [MYLIST]: () => ok([item()]),
        [REQUESTDL]: () => ok("https://cdn.torbox.example/dl/1"),
      }),
    );
    const u = createTorboxUsenet(KEY, { selectFile, cache: memoryKv() });
    expect(await u.resolve(target())).toEqual({
      status: "ok",
      url: "https://cdn.torbox.example/dl/1",
      filename: "Show.S01E02.mkv",
    });
    const dl = calls.find((c) => c.url.pathname.endsWith("/usenet/requestdl"));
    expect(dl?.url.searchParams.get("usenet_id")).toBe("77");
    expect(dl?.url.searchParams.get("file_id")).toBe("4");
    expect(dl?.url.searchParams.get("redirect")).toBe("false");
    expect(dl?.url.searchParams.get("user_ip")).toBe("203.0.113.7");
  });

  it("adds a new NZB only if TorBox has it cached", async () => {
    const calls = mockFetch(
      route({
        [MYLIST]: (r) =>
          r.url.searchParams.get("id") === "77" ? ok(item()) : tbError("ITEM_NOT_FOUND", 404),
        [CREATE]: () => ok({ usenetdownload_id: 77, hash: U1 }),
        [REQUESTDL]: () => ok("https://cdn.torbox.example/dl/2"),
      }),
    );
    const u = createTorboxUsenet(KEY, { selectFile });
    expect(await u.resolve(target())).toMatchObject({ status: "ok" });
    const create = calls.find((c) => c.url.pathname.endsWith("/createusenetdownload"));
    const form = new URLSearchParams(create?.body ?? "");
    expect(form.get("link")).toBe(NZB);
    expect(form.get("add_only_if_cached")).toBe("true");
  });

  it("answers not_cached when TorBox doesn't have it (no real download)", async () => {
    const calls = mockFetch(
      route({
        [MYLIST]: () => tbError("ITEM_NOT_FOUND", 404),
        [CREATE]: () => tbError("DOWNLOAD_NOT_CACHED", 404),
      }),
    );
    const u = createTorboxUsenet(KEY, { selectFile });
    expect(await u.resolve(target())).toMatchObject({ status: "error", code: "not_cached" });
    expect(calls.filter((c) => c.url.pathname.endsWith("/createusenetdownload"))).toHaveLength(1);
  });

  it("refuses NZB links that aren't TorBox's own, without a request", async () => {
    const calls = mockFetch(route({}));
    const u = createTorboxUsenet(KEY, { selectFile });
    expect(await u.resolve(target({ nzb: "https://evil.example/a.nzb" }))).toMatchObject({
      status: "error",
      code: "failed",
    });
    expect(calls).toHaveLength(0);
  });

  it("reports progress while TorBox prepares the item", async () => {
    mockFetch(
      route({
        [MYLIST]: () =>
          ok([item({ download_finished: false, download_present: false, progress: 0.42 })]),
      }),
    );
    const u = createTorboxUsenet(KEY, { selectFile });
    expect(await u.resolve(target())).toEqual({ status: "downloading", progress: 42 });
  });
});
