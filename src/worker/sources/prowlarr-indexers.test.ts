import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { ProwlarrConfig } from "../core/types.ts";
import { json, memoryKv, mockFetch, notFound } from "./fetch-mock.ts";
import { privateIndexers } from "./prowlarr-indexers.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const cfg: ProwlarrConfig = { url: "https://prowlarr.example.com/", apiKey: "prowlarr-key-9" };
const signal = () => new AbortController().signal;

describe("privateIndexers", () => {
  it("lists private indexers once and serves them from KV afterwards", async () => {
    const calls = mockFetch((req) =>
      req.url.pathname === "/api/v1/indexer"
        ? json([
            { id: 1, name: "Open", privacy: "public" },
            { id: 2, name: "Members", privacy: "semiPrivate" },
            { id: 3, name: "Closed", privacy: "private" },
            { name: "no id", privacy: "private" },
          ])
        : notFound(req),
    );
    const cache = memoryKv();
    expect([...(await privateIndexers(cfg, { signal: signal(), cache }))]).toEqual([3]);
    expect([...(await privateIndexers(cfg, { signal: signal(), cache }))]).toEqual([3]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.headers.get("x-api-key")).toBe("prowlarr-key-9");
    expect(calls[0]?.url.search).toBe("");
    // the key holds neither the URL nor the API key in clear
    for (const k of cache.store.keys()) expect(k).not.toMatch(/prowlarr\.example|key-9/);
  });

  it("returns an empty set (and caches nothing) when Prowlarr fails", async () => {
    mockFetch(() => json({ message: "nope" }, 500));
    const cache = memoryKv();
    expect((await privateIndexers(cfg, { signal: signal(), cache })).size).toBe(0);
    expect(cache.store.size).toBe(0);
  });
});
