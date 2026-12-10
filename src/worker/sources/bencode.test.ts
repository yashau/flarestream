import { describe, expect, it } from "vite-plus/test";
import { findInfoSlice, torrentInfoHash } from "./bencode.ts";

const enc = (s: string) => new TextEncoder().encode(s);

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** A tiny multi-file torrent; `pieces` holds raw bytes including 'e', 'd', ':' and digits. */
function buildTorrent(): { torrent: Uint8Array; info: Uint8Array } {
  const pieces = new Uint8Array(20).map((_, i) => [0x65, 0x64, 0x3a, 0x31, 0x00][i % 5] as number);
  const info = concat(
    enc("d5:filesld6:lengthi5e4:pathl5:a.mkveed6:lengthi-0e4:pathl3:sub5:b.srteee"),
    enc("4:name4:pack12:piece lengthi16384e6:pieces20:"),
    pieces,
    enc("e"),
  );
  const torrent = concat(
    enc("d8:announce22:http://t.example/annou13:announce-listll3:udpee7:comment3:hi!4:info"),
    info,
    enc("8:url-listl0:ee"),
  );
  return { torrent, info };
}

async function sha1Hex(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-1", bytes));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("bencode info hash", () => {
  it("finds the exact info slice and hashes it", async () => {
    const { torrent, info } = buildTorrent();
    expect(findInfoSlice(torrent)).toEqual(info);
    const expected = await sha1Hex(info);
    expect(await torrentInfoHash(torrent)).toBe(expected);
    expect(expected).toMatch(/^[0-9a-f]{40}$/);
  });

  it.each([
    ["empty", ""],
    ["not a dict", "l4:infoe"],
    ["info is not a dict", "d4:info3:abce"],
    ["no info", "d3:foo3:bare"],
    ["truncated string", "d4:infod4:name99:shorte"],
    ["unterminated", "d4:infod4:name1:a"],
    ["bad integer", "d1:aie4:infodee"],
    ["html", "<html>nope</html>"],
  ])("returns null for %s", async (_name, raw) => {
    expect(await torrentInfoHash(enc(raw))).toBeNull();
  });

  it("rejects absurd nesting instead of recursing without bound", () => {
    const deep = enc(`d4:info${"l".repeat(200)}${"e".repeat(200)}e`);
    expect(findInfoSlice(deep)).toBeNull();
  });
});
