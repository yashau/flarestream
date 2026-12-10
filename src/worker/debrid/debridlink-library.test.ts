import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { LibraryEntry } from "../library/groups.ts";
import { json, mockFetch, type RecordedRequest } from "../sources/fetch-mock.ts";
import {
  debridLinkLibraryAdmin,
  debridLinkLibraryFiles,
  fetchDebridLinkLibrary,
} from "./debridlink-library.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const KEY = "dl-secret-key-000002";
const A = "a".repeat(40);
const B = "b".repeat(40);

const row = (id: string, hash: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `Movie.${id}.2020.1080p`,
  created: 1_700_000_000,
  hashString: hash.toUpperCase(),
  status: 100,
  totalSize: 2_000_000_000,
  downloadPercent: 100,
  isZip: false,
  files: [
    {
      id: `${id}-1`,
      name: `Movie.${id}.2020.1080p.mkv`,
      size: 2_000_000_000,
      downloadPercent: 100,
    },
  ],
  ...over,
});

const ok = (value: unknown, next = -1) =>
  json({ success: true, value, pagination: { page: 0, pages: 1, next, previous: -1 } });

describe("Debrid-Link library", () => {
  it("lists finished torrents with their ids and video facts", async () => {
    const calls = mockFetch(() =>
      ok([row("t1", A), row("t2", B, { status: 4, downloadPercent: 50 })]),
    );
    const items = await fetchDebridLinkLibrary(KEY, {});
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      hash: A,
      id: "t1",
      size: 2_000_000_000,
      added: new Date(1_700_000_000_000).toISOString(),
      videos: 1,
    });
    const req = calls[0] as RecordedRequest;
    expect(req.url.searchParams.get("perPage")).toBe("500");
    expect(req.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(req.url.toString()).not.toContain(KEY);
  });

  it("reads the files of library torrents in one request", async () => {
    const calls = mockFetch(() => ok([row("t1", A), row("t2", B)]));
    const entries = [
      { item: { hash: A, name: "a", size: null, id: "t1" } },
      { item: { hash: B, name: "b", size: null, id: "t2" } },
      { item: { hash: "c".repeat(40), name: "c", size: null } },
    ] as unknown as LibraryEntry[];
    const files = await debridLinkLibraryFiles(entries, {
      apiKey: KEY,
      accountHash: "h",
      cache: { get: async () => null, put: async () => {} },
    });
    expect(calls).toHaveLength(1);
    expect((calls[0] as RecordedRequest).url.searchParams.get("ids")).toBe("t1,t2");
    expect(files.get(A)).toEqual([
      { id: "t1-1", name: "Movie.t1.2020.1080p.mkv", sizeBytes: 2_000_000_000 },
    ]);
    expect(files.has(B)).toBe(true);
  });

  it("clean-up: lists every page and removes by id", async () => {
    const calls = mockFetch((req) => {
      if (req.method === "DELETE") return json({ success: true });
      return req.url.searchParams.get("page") === "0"
        ? ok([row("t1", A)], 1)
        : ok([row("t2", B, { status: 4, downloadPercent: 10 })]);
    });
    const admin = debridLinkLibraryAdmin(KEY, {});
    expect(await admin.list()).toEqual([
      { id: "t1", hash: A, name: "Movie.t1.2020.1080p", finished: true },
      { id: "t2", hash: B, name: "Movie.t2.2020.1080p", finished: false },
    ]);
    await admin.remove("t2");
    const del = calls[2] as RecordedRequest;
    expect(`${del.method} ${del.url.pathname}`).toBe("DELETE /api/v2/seedbox/t2/remove");
  });

  it("clean-up: an error is reported, never retried, without the key", async () => {
    const calls = mockFetch(() => json({ success: false, error: "floodDetected" }, 429));
    const err = await debridLinkLibraryAdmin(KEY, {})
      .list()
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).message)).not.toContain(KEY);
    expect(calls).toHaveLength(1);
  });
});
