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

function keyIs(buf: Uint8Array, start: number, end: number, name: string): boolean {
  if (end - start !== name.length) return false;
  for (let i = 0; i < name.length; i++) if (buf[start + i] !== name.charCodeAt(i)) return false;
  return true;
}

/** The raw bytes of the value stored under ASCII `name` in the dictionary `dict`, or null. */
function dictValue(dict: Uint8Array, name: string): Uint8Array | null {
  if (dict[0] !== D) return null;
  let p = 1;
  while (p < dict.length && dict[p] !== E) {
    const key = readString(dict, p);
    if (!key) return null;
    const valueStart = key.end;
    const valueEnd = skipValue(dict, valueStart, 1);
    if (valueEnd < 0) return null;
    if (keyIs(dict, key.start, key.end, name)) return dict.subarray(valueStart, valueEnd);
    p = valueEnd;
  }
  return null;
}

/** The raw bencoded bytes of the top-level `info` dictionary, or null. */
export function findInfoSlice(buf: Uint8Array): Uint8Array | null {
  const info = dictValue(buf, "info");
  return info && info[0] === D ? info : null;
}

/**
 * Whether a .torrent is marked private (`private: 1` inside `info`, BEP 27): clients must then
 * use only its trackers (no DHT / PEX), so it can only be added from the file or a magnet
 * carrying those trackers. Null when the bytes aren't a torrent.
 */
export function torrentIsPrivate(buf: Uint8Array): boolean | null {
  const info = findInfoSlice(buf);
  if (!info) return null;
  const flag = dictValue(info, "private");
  return flag !== null && new TextDecoder().decode(flag) === "i1e";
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
