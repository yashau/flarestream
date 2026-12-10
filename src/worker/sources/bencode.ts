/**
 * Minimal bencode walker: finds the exact raw bytes of the top-level `info` dictionary
 * of a .torrent so its SHA-1 (the BitTorrent v1 info hash) can be computed. Nothing is
 * decoded beyond what is needed to skip values; malformed input returns null.
 */

const MAX_DEPTH = 64;
const D = 0x64; // d
const L = 0x6c; // l
const I = 0x69; // i
const E = 0x65; // e
const COLON = 0x3a;

function isDigit(b: number | undefined): boolean {
  return b !== undefined && b >= 0x30 && b <= 0x39;
}

/** Reads a byte string at `pos`; returns [start, end) of its content and the next position. */
function readString(buf: Uint8Array, pos: number): { start: number; end: number } | null {
  let p = pos;
  let len = 0;
  if (!isDigit(buf[p])) return null;
  while (isDigit(buf[p])) {
    len = len * 10 + ((buf[p] as number) - 0x30);
    if (len > buf.length) return null;
    p++;
  }
  if (buf[p] !== COLON) return null;
  const start = p + 1;
  const end = start + len;
  return end <= buf.length ? { start, end } : null;
}

/** Returns the position just after the value starting at `pos`, or -1 if malformed. */
function skipValue(buf: Uint8Array, pos: number, depth: number): number {
  if (depth > MAX_DEPTH) return -1;
  const b = buf[pos];
  if (b === I) {
    const end = buf.indexOf(E, pos + 1);
    return end > pos + 1 ? end + 1 : -1;
  }
  if (b === L || b === D) {
    let p = pos + 1;
    while (p < buf.length && buf[p] !== E) {
      if (b === D) {
        const key = readString(buf, p);
        if (!key) return -1;
        p = key.end;
      }
      p = skipValue(buf, p, depth + 1);
      if (p < 0) return -1;
    }
    return p < buf.length ? p + 1 : -1;
  }
  const s = readString(buf, pos);
  return s ? s.end : -1;
}

/** The raw bencoded bytes of the top-level `info` dictionary, or null. */
export function findInfoSlice(buf: Uint8Array): Uint8Array | null {
  if (buf[0] !== D) return null;
  let p = 1;
  while (p < buf.length && buf[p] !== E) {
    const key = readString(buf, p);
    if (!key) return null;
    const isInfo =
      key.end - key.start === 4 &&
      buf[key.start] === 0x69 &&
      buf[key.start + 1] === 0x6e &&
      buf[key.start + 2] === 0x66 &&
      buf[key.start + 3] === 0x6f;
    const valueStart = key.end;
    const valueEnd = skipValue(buf, valueStart, 1);
    if (valueEnd < 0) return null;
    if (isInfo) return buf[valueStart] === D ? buf.subarray(valueStart, valueEnd) : null;
    p = valueEnd;
  }
  return null;
}

/** 40-char lowercase hex v1 info hash of a .torrent file, or null if it isn't one. */
export async function torrentInfoHash(buf: Uint8Array): Promise<string | null> {
  const info = findInfoSlice(buf);
  if (!info) return null;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", info));
  let hex = "";
  for (const b of digest) hex += b.toString(16).padStart(2, "0");
  return hex;
}
