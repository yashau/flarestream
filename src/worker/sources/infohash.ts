/**
 * Info-hash resolution for source results that lack one:
 *   magnet (xt=urn:btih: hex or base32) → downloadUrl (magnet redirect or .torrent body).
 */
import type { ProwlarrConfig, SourceResult } from "../core/types.ts";
import { fetchWithRetry, MAX_OUTBOUND_CONNECTIONS } from "../lib/http.ts";
import { torrentInfoHash } from "./bencode.ts";
import { prowlarrHeaders } from "./prowlarr-http.ts";

/** Workers allow 6 simultaneous outbound connections per request: keep one free. */
export const RESOLVE_CONCURRENCY = MAX_OUTBOUND_CONNECTIONS;
export const RESOLVE_ITEM_TIMEOUT_MS = 8000;
/** .torrent files above this are refused (metadata for huge packs is still far below) */
export const MAX_TORRENT_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 5;

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32ToHex(input: string): string | null {
  let bits = 0;
  let value = 0;
  let hex = "";
  for (const ch of input.toUpperCase()) {
    const idx = BASE32.indexOf(ch);
    if (idx < 0) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      hex += ((value >>> bits) & 0xff).toString(16).padStart(2, "0");
    }
  }
  return hex.length === 40 ? hex : null;
}

/** Accepts a 40-char hex or 32-char base32 v1 info hash; returns lowercase hex or null. */
export function normalizeInfoHash(raw: string | null | undefined): string | null {
  const s = raw?.trim();
  if (!s) return null;
  if (/^[0-9a-fA-F]{40}$/.test(s)) return s.toLowerCase();
  if (/^[A-Za-z2-7]{32}$/.test(s)) return base32ToHex(s);
  return null;
}

/** Info hash from a magnet URI's `xt=urn:btih:` parameter(s). */
export function infoHashFromMagnet(magnet: string | null | undefined): string | null {
  if (!magnet?.toLowerCase().startsWith("magnet:?")) return null;
  const query = magnet.slice(magnet.indexOf("?") + 1);
  for (const part of query.split("&")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).toLowerCase() !== "xt") continue;
    let value: string;
    try {
      value = decodeURIComponent(part.slice(eq + 1));
    } catch {
      continue;
    }
    const m = /^urn:btih:(.+)$/i.exec(value.trim());
    const hash = normalizeInfoHash(m?.[1]);
    if (hash) return hash;
  }
  return null;
}

function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

async function readCapped(res: Response, cap: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > cap) return null;
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

/**
 * Follows a download URL by hand (redirect: "manual") so a `Location: magnet:` can be
 * read, and so Prowlarr headers are only ever sent to the Prowlarr origin.
 */
export async function infoHashFromDownloadUrl(
  url: string,
  opts: { signal: AbortSignal; prowlarr?: ProwlarrConfig; timeoutMs?: number },
): Promise<string | null> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const fromMagnet = infoHashFromMagnet(current);
    if (fromMagnet) return fromMagnet;
    if (!/^https?:\/\//i.test(current)) return null;
    const headers =
      opts.prowlarr && sameOrigin(current, opts.prowlarr.url) ? prowlarrHeaders(opts.prowlarr) : {};
    const res = await fetchWithRetry(current, {
      headers,
      redirect: "manual",
      signal: opts.signal,
      timeoutMs: opts.timeoutMs ?? RESOLVE_ITEM_TIMEOUT_MS,
      retries: 0,
      label: "torrent download",
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location) return null;
      current = location.toLowerCase().startsWith("magnet:")
        ? location
        : new URL(location, current).toString();
      continue;
    }
    const bytes = await readCapped(res, MAX_TORRENT_BYTES);
    if (!bytes) return null;
    const hash = await torrentInfoHash(bytes);
    if (hash) return hash;
    // Some indexers answer with the magnet as a text body.
    const text = new TextDecoder().decode(bytes.subarray(0, 4096)).trim();
    return infoHashFromMagnet(text);
  }
  return null;
}

/**
 * Fills `infoHash` (lowercase hex) for results that lack one, keeping input order.
 * Magnets are parsed locally; at most `limit` downloads are attempted, RESOLVE_CONCURRENCY
 * at a time, each bounded by RESOLVE_ITEM_TIMEOUT_MS. Unresolvable results are dropped.
 */
export async function resolveInfoHashes(
  results: SourceResult[],
  opts: { limit: number; signal: AbortSignal; prowlarr?: ProwlarrConfig },
): Promise<SourceResult[]> {
  const out: (SourceResult | null)[] = results.map((r) => {
    const hash =
      normalizeInfoHash(r.infoHash) ??
      infoHashFromMagnet(r.magnet) ??
      infoHashFromMagnet(r.downloadUrl);
    return hash ? { ...r, infoHash: hash } : null;
  });

  const pending: number[] = [];
  results.forEach((r, i) => {
    if (out[i] === null && r.downloadUrl && pending.length < Math.max(0, opts.limit))
      pending.push(i);
  });

  let next = 0;
  const worker = async () => {
    while (next < pending.length && !opts.signal.aborted) {
      const i = pending[next++] as number;
      const r = results[i] as SourceResult;
      try {
        const hash = await infoHashFromDownloadUrl(r.downloadUrl as string, opts);
        if (hash) out[i] = { ...r, infoHash: hash };
      } catch {
        // unresolvable: dropped
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(RESOLVE_CONCURRENCY, pending.length) }, worker));

  const seen = new Set<string>();
  const resolved: SourceResult[] = [];
  for (const r of out) {
    if (!r?.infoHash || seen.has(r.infoHash)) continue;
    seen.add(r.infoHash);
    resolved.push(r);
  }
  return resolved;
}
