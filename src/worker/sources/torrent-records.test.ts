import { describe, expect, it } from "vite-plus/test";
import type { SourceResult } from "../core/types.ts";
import { torrentInfoHash } from "./bencode.ts";
import { memoryKv } from "./fetch-mock.ts";
import {
  getTorrentRecord,
  MAX_STORED_TORRENT_BYTES,
  putTorrentRecord,
  TORRENT_RECORD_TTL_S,
} from "./torrent-records.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const TORRENT = enc("d8:announce9:t/passkey4:infod4:name1:p7:privatei1eee");
const OTHER = "d".repeat(40);
const TRACKER_MAGNET = `magnet:?xt=urn:btih:${OTHER}&tr=https%3A%2F%2Ft.example%2Fannounce`;

const result = (over: Partial<SourceResult>): SourceResult => ({
  infoHash: null,
  title: "Private.Release.1080p",
  sizeBytes: 1,
  seeders: 1,
  origin: "idx",
  magnet: null,
  downloadUrl: null,
  ...over,
});

describe("torrent records", () => {
  it("round-trips a private .torrent for 7 days", async () => {
    const kv = memoryKv();
    const puts: unknown[] = [];
    const put = kv.put.bind(kv);
    kv.put = (async (key: string, value: string, opts?: unknown) => {
      puts.push(opts);
      await put(key, value);
    }) as typeof kv.put;
    const hash = (await torrentInfoHash(TORRENT)) as string;
    await putTorrentRecord(kv, result({ infoHash: hash, private: true, torrent: TORRENT }));
    expect(puts).toEqual([{ expirationTtl: TORRENT_RECORD_TTL_S }]);
    expect(TORRENT_RECORD_TTL_S).toBe(7 * 86_400);
    const rec = await getTorrentRecord(kv, hash.toUpperCase());
    expect(rec).toEqual({ private: true, torrent: TORRENT, magnet: null });
  });

  it("writes nothing for public results", async () => {
    const kv = memoryKv();
    await putTorrentRecord(kv, result({ infoHash: OTHER, torrent: TORRENT }));
    expect(kv.store.size).toBe(0);
    expect(await getTorrentRecord(kv, OTHER)).toBeNull();
  });

  it("keeps a tracker magnet, drops a bare one and oversized files", async () => {
    const kv = memoryKv();
    const big = new Uint8Array(MAX_STORED_TORRENT_BYTES + 1);
    await putTorrentRecord(
      kv,
      result({ infoHash: OTHER, private: true, magnet: TRACKER_MAGNET, torrent: big }),
    );
    expect(await getTorrentRecord(kv, OTHER)).toEqual({
      private: true,
      torrent: null,
      magnet: TRACKER_MAGNET,
    });
    const bare = `magnet:?xt=urn:btih:${OTHER}&dn=x`;
    await putTorrentRecord(kv, result({ infoHash: OTHER, private: true, magnet: bare }));
    expect(await getTorrentRecord(kv, OTHER)).toEqual({
      private: true,
      torrent: null,
      magnet: null,
    });
  });

  it("never returns a file or magnet for another hash", async () => {
    const kv = memoryKv();
    // a record stored under OTHER holding a different torrent and magnet
    await putTorrentRecord(
      kv,
      result({ infoHash: OTHER, private: true, torrent: TORRENT, magnet: TRACKER_MAGNET }),
    );
    const key = [...kv.store.keys()][0] as string;
    const stored = JSON.parse(kv.store.get(key) as string) as { magnet: string };
    stored.magnet = TRACKER_MAGNET.replace(OTHER, "e".repeat(40));
    kv.store.set(key, JSON.stringify(stored));
    expect(await getTorrentRecord(kv, OTHER)).toEqual({
      private: true,
      torrent: null,
      magnet: null,
    });
  });
});
