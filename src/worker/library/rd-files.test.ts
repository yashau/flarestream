import { describe, expect, it } from "vite-plus/test";
import type { SourceCache } from "../core/types.ts";
import { parseRelease } from "../engine/title.ts";
import type { LibraryEntry } from "./groups.ts";
import { RD_INFO_PER_REQUEST, rdLibraryFiles, selectedFiles } from "./rd-files.ts";

const KEY = "rd-secret-key-123456";
const h = (n: number) => n.toString(16).padStart(40, "0");

function memoryCache() {
  const store = new Map<string, unknown>();
  const cache: SourceCache = {
    get: async <T>(k: string) => (store.get(k) as T | undefined) ?? null,
    put: async (k, v) => void store.set(k, v),
  };
  return { cache, store };
}

const entry = (n: number, id = `T${n}`): LibraryEntry => ({
  item: { hash: h(n), name: `Show.S01.1080p.${n}`, size: 1, ...(id ? { id } : {}) },
  parsed: parseRelease(`Show.S01.1080p.${n}`),
});

const INFO = {
  files: [
    { id: 1, path: "/Show.S01/Show.S01E01.mkv", bytes: 100, selected: 1 },
    { id: 2, path: "/Show.S01/Show.S01E02.mkv", bytes: 200, selected: 1 },
    { id: 3, path: "/Show.S01/extras.nfo", bytes: 1, selected: 0 },
  ],
};

function infoFetch(fail = new Set<string>()) {
  const urls: string[] = [];
  const auth: string[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    urls.push(url);
    auth.push(new Headers(init?.headers).get("authorization") ?? "");
    const id = url.split("/").pop() ?? "";
    if (fail.has(id)) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify(INFO), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, urls, auth };
}

describe("selectedFiles", () => {
  it("keeps only selected files, with 1-based ids and paths without the leading slash", () => {
    expect(selectedFiles(INFO)).toEqual([
      { id: "1", name: "Show.S01/Show.S01E01.mkv", sizeBytes: 100 },
      { id: "2", name: "Show.S01/Show.S01E02.mkv", sizeBytes: 200 },
    ]);
    expect(selectedFiles({})).toEqual([]);
  });
});

describe("rdLibraryFiles", () => {
  it("reads torrents/info with the key, then serves the files from KV", async () => {
    const { cache, store } = memoryCache();
    const net = infoFetch();
    const deps = { apiKey: KEY, accountHash: "acct", cache, fetch: net.f };
    const first = await rdLibraryFiles([entry(1)], deps);
    expect(first.get(h(1))?.map((f) => f.id)).toEqual(["1", "2"]);
    expect(net.urls).toEqual(["https://api.real-debrid.com/rest/1.0/torrents/info/T1"]);
    expect(net.auth).toEqual([`Bearer ${KEY}`]);
    expect([...store.keys()]).toEqual([`rdfiles:v1:acct:${h(1)}`]);
    const again = await rdLibraryFiles([entry(1)], deps);
    expect(again).toEqual(first);
    expect(net.urls).toHaveLength(1);
  });

  it(`reads at most ${RD_INFO_PER_REQUEST} torrents per request, newest first, and caches no failure`, async () => {
    const { cache } = memoryCache();
    const net = infoFetch(new Set(["T2"]));
    const entries = Array.from({ length: RD_INFO_PER_REQUEST + 5 }, (_, i) => entry(i + 1));
    const deps = { apiKey: KEY, accountHash: "acct", cache, fetch: net.f };
    const first = await rdLibraryFiles(entries, deps);
    expect(net.urls).toHaveLength(RD_INFO_PER_REQUEST);
    expect(first.size).toBe(RD_INFO_PER_REQUEST - 1);
    expect(first.has(h(2))).toBe(false);
    // the next request reads the failed one again and the ones that didn't fit
    net.urls.length = 0;
    await rdLibraryFiles(entries, deps);
    expect(net.urls.map((u) => u.split("/").pop())).toEqual([
      "T2",
      "T11",
      "T12",
      "T13",
      "T14",
      "T15",
    ]);
  });

  it("skips torrents without a Real-Debrid id (older cached listings)", async () => {
    const net = infoFetch();
    const out = await rdLibraryFiles([entry(1, "")], {
      apiKey: KEY,
      accountHash: "acct",
      cache: memoryCache().cache,
      fetch: net.f,
    });
    expect(out.size).toBe(0);
    expect(net.urls).toHaveLength(0);
  });
});
