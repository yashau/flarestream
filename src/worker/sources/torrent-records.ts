/**
 * Search-time record of a private torrent, read again when it is played: play URLs carry only
 * the info hash, and a private torrent can't be fetched by hash (no DHT / PEX), so the debrid
 * service needs the .torrent file or a magnet with the tracker list. One KV entry per hash,
 * written only for private results that reach a stream list.
 *
 * The bytes and magnet may embed a tracker passkey: they stay in KV, never in URLs or logs.
 */
import type { SourceResult } from "../core/types.ts";
import { base64ToBytes, bytesToBase64 } from "../lib/crypto.ts";
import { createKvCache } from "../lib/kv-cache.ts";
import { torrentInfoHash } from "./bencode.ts";
import { infoHashFromMagnet, magnetHasTrackers } from "./infohash.ts";

/** how long a record lives after the last search that listed the torrent */
export const TORRENT_RECORD_TTL_S = 7 * 24 * 3600;
/** larger .torrent files are not stored (the magnet is kept if it has trackers) */
export const MAX_STORED_TORRENT_BYTES = 2 * 1024 * 1024;

const KEY_PREFIX = "torrent:v1:";

interface Stored {
  private: boolean;
  /** base64 .torrent */
  torrent: string | null;
  magnet: string | null;
}

export interface TorrentRecord {
  private: boolean;
  torrent: Uint8Array | null;
  magnet: string | null;
}

/** Writes the record of a private result (no-op for public ones or without a hash). */
export async function putTorrentRecord(
  kv: KVNamespace | undefined,
  result: SourceResult,
): Promise<void> {
  const hash = result.infoHash?.toLowerCase();
  if (!result.private || !hash) return;
  const bytes = result.torrent ?? null;
  const stored: Stored = {
    private: true,
    torrent: bytes && bytes.byteLength <= MAX_STORED_TORRENT_BYTES ? bytesToBase64(bytes) : null,
    magnet: magnetHasTrackers(result.magnet) ? (result.magnet ?? null) : null,
  };
  await createKvCache(kv, KEY_PREFIX).put(hash, stored, TORRENT_RECORD_TTL_S);
}

/**
 * The record for `infoHash`, or null. The .torrent / magnet are checked against the hash so a
 * stale or mixed-up record can never add a different torrent.
 */
export async function getTorrentRecord(
  kv: KVNamespace | undefined,
  infoHash: string,
): Promise<TorrentRecord | null> {
  const hash = infoHash.toLowerCase();
  const stored = await createKvCache(kv, KEY_PREFIX).get<Stored>(hash);
  if (!stored || typeof stored !== "object") return null;
  let torrent: Uint8Array | null = null;
  if (typeof stored.torrent === "string") {
    try {
      const bytes = base64ToBytes(stored.torrent);
      if ((await torrentInfoHash(bytes)) === hash) torrent = bytes;
    } catch {
      // unreadable: ignored
    }
  }
  const magnet =
    typeof stored.magnet === "string" && infoHashFromMagnet(stored.magnet) === hash
      ? stored.magnet
      : null;
  return { private: stored.private === true, torrent, magnet };
}
