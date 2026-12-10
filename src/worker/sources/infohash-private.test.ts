import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { SourceResult } from "../core/types.ts";
import { torrentInfoHash } from "./bencode.ts";
import { mockFetch, notFound } from "./fetch-mock.ts";
import { resolveInfoHashes } from "./infohash.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const enc = (s: string) => new TextEncoder().encode(s);
const PRIVATE_TORRENT = enc("d8:announce9:t/passkey4:infod4:name1:p7:privatei1eee");
const PUBLIC_TORRENT = enc("d8:announce3:t/a4:infod4:name1:qee");
const OTHER = "c".repeat(40);

const result = (over: Partial<SourceResult>): SourceResult => ({
  infoHash: null,
  title: "Some.Release.1080p",
  sizeBytes: 1,
  seeders: 1,
  origin: "idx",
  magnet: null,
  downloadUrl: null,
  ...over,
});

const torrentResponse = (bytes: Uint8Array) =>
  new Response(new Uint8Array(bytes), { headers: { "content-type": "application/x-bittorrent" } });

const run = (results: SourceResult[], privateIndexers = new Set<number>()) =>
  resolveInfoHashes(results, { limit: 10, signal: new AbortController().signal, privateIndexers });

describe("resolveInfoHashes private torrents", () => {
  it("flags .torrent files marked private and keeps only their bytes", async () => {
    const privHash = await torrentInfoHash(PRIVATE_TORRENT);
    const pubHash = await torrentInfoHash(PUBLIC_TORRENT);
    mockFetch((req) => {
      if (req.url.pathname === "/priv") return torrentResponse(PRIVATE_TORRENT);
      if (req.url.pathname === "/pub") return torrentResponse(PUBLIC_TORRENT);
      return notFound(req);
    });
    const out = await run([
      result({ downloadUrl: "https://dl.example/priv" }),
      result({ downloadUrl: "https://dl.example/pub" }),
    ]);
    expect(out.map((r) => r.infoHash)).toEqual([privHash, pubHash]);
    expect(out[0]).toMatchObject({ private: true, torrent: PRIVATE_TORRENT });
    expect(out[1]?.private).toBeUndefined();
    expect(out[1]?.torrent).toBeUndefined();
  });

  it("downloads the .torrent of a private-indexer release that came with only a hash", async () => {
    const hash = await torrentInfoHash(PRIVATE_TORRENT);
    const calls = mockFetch((req) =>
      req.url.pathname === "/t" ? torrentResponse(PRIVATE_TORRENT) : notFound(req),
    );
    const out = await run(
      [
        result({ infoHash: hash, indexerId: 3, downloadUrl: "https://dl.example/t" }),
        // public indexer, hash known: never downloaded
        result({ infoHash: OTHER, indexerId: 4, downloadUrl: "https://dl.example/public" }),
      ],
      new Set([3]),
    );
    expect(calls.map((c) => c.url.pathname)).toEqual(["/t"]);
    expect(out[0]).toMatchObject({ infoHash: hash, private: true, torrent: PRIVATE_TORRENT });
    expect(out[1]?.private).toBeUndefined();
  });

  it("uses a private-indexer magnet with trackers as is (no download)", async () => {
    const calls = mockFetch(notFound);
    const magnet = `magnet:?xt=urn:btih:${OTHER}&tr=https%3A%2F%2Ft.example%2Fpk%2Fannounce`;
    const out = await run(
      [result({ magnet, indexerId: 3, downloadUrl: "https://dl.example/t" })],
      new Set([3]),
    );
    expect(calls).toHaveLength(0);
    expect(out[0]).toMatchObject({ infoHash: OTHER, private: true, magnet });
  });

  it("keeps the reported hash, without a file, when the download is another torrent", async () => {
    mockFetch(() => torrentResponse(PUBLIC_TORRENT));
    const out = await run(
      [result({ infoHash: OTHER, indexerId: 3, downloadUrl: "https://dl.example/t" })],
      new Set([3]),
    );
    expect(out[0]).toMatchObject({ infoHash: OTHER, private: true });
    expect(out[0]?.torrent).toBeUndefined();
  });
});
