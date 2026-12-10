import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { ProwlarrConfig, SourceResult } from "../core/types.ts";
import { mockFetch, notFound } from "./fetch-mock.ts";
import { infoHashFromMagnet, normalizeInfoHash, resolveInfoHashes } from "./infohash.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const HEX = "08ada5a7a6183aae1e09d831df6748d566095a10";
/** RFC 4648 base32 of the 20 bytes above (computed independently by the encoder below). */
function base32(hex: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (let i = 0; i < hex.length; i += 2)
    bits += parseInt(hex.slice(i, i + 2), 16)
      .toString(2)
      .padStart(8, "0");
  let out = "";
  for (let i = 0; i < bits.length; i += 5)
    out += alphabet[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  return out;
}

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

const prowlarr: ProwlarrConfig = {
  url: "https://prowlarr.example.com/",
  apiKey: "prowlarr-key-123",
  accessClientId: "cid.access",
  accessClientSecret: "csecret",
};

/** bencoded torrent with a known info dict */
const INFO = "d6:lengthi1e4:name1:a12:piece lengthi16384e6:pieces0:e";
const TORRENT = `d8:announce4:http4:info${INFO}e`;

async function sha1Hex(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("info hash parsing", () => {
  it("normalises hex and base32 hashes", () => {
    expect(base32("0".repeat(40))).toBe("A".repeat(32));
    expect(normalizeInfoHash(HEX.toUpperCase())).toBe(HEX);
    expect(normalizeInfoHash(base32(HEX))).toBe(HEX);
    expect(normalizeInfoHash(base32(HEX).toLowerCase())).toBe(HEX);
    expect(normalizeInfoHash("f".repeat(39))).toBeNull();
    expect(normalizeInfoHash("1".repeat(32))).toBeNull();
    expect(normalizeInfoHash(null)).toBeNull();
  });

  it("reads xt=urn:btih from magnets (hex, base32, encoded, any position)", () => {
    expect(infoHashFromMagnet(`magnet:?xt=urn:btih:${HEX}&dn=x`)).toBe(HEX);
    expect(infoHashFromMagnet(`magnet:?dn=x&tr=udp%3A%2F%2Ft&xt=urn%3Abtih%3A${base32(HEX)}`)).toBe(
      HEX,
    );
    expect(infoHashFromMagnet(`MAGNET:?XT=URN:BTIH:${HEX.toUpperCase()}`)).toBe(HEX);
    expect(infoHashFromMagnet("magnet:?xt=urn:btmh:1220abcd")).toBeNull();
    expect(infoHashFromMagnet("https://example.com/?xt=urn:btih:" + HEX)).toBeNull();
    expect(infoHashFromMagnet("magnet:?xt=%E0%A4%A")).toBeNull();
  });
});

describe("resolveInfoHashes", () => {
  it("keeps known hashes, parses magnets, follows magnet redirects and hashes .torrent bodies", async () => {
    const expected = await sha1Hex(INFO);
    const calls = mockFetch((req) => {
      if (req.url.pathname === "/1/download") {
        return new Response(null, {
          status: 301,
          headers: { location: `magnet:?xt=urn:btih:${"b".repeat(40)}` },
        });
      }
      if (req.url.pathname === "/2/download") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://tracker.example.org/t/2.torrent" },
        });
      }
      if (req.url.hostname === "tracker.example.org") return new Response(TORRENT);
      if (req.url.pathname === "/3/download") return new Response("<html>not a torrent</html>");
      return notFound(req);
    });
    const input = [
      result({ title: "known", infoHash: "A".repeat(40) }),
      result({ title: "magnet", magnet: `magnet:?xt=urn:btih:${HEX}` }),
      result({
        title: "redirect",
        downloadUrl: "https://prowlarr.example.com/1/download?apikey=x",
      }),
      result({ title: "torrent", downloadUrl: "https://prowlarr.example.com/2/download?apikey=x" }),
      result({ title: "junk", downloadUrl: "https://prowlarr.example.com/3/download?apikey=x" }),
      result({ title: "nothing" }),
    ];
    const out = await resolveInfoHashes(input, {
      limit: 10,
      signal: new AbortController().signal,
      prowlarr,
    });
    expect(out.map((r) => [r.title, r.infoHash])).toEqual([
      ["known", "a".repeat(40)],
      ["magnet", HEX],
      ["redirect", "b".repeat(40)],
      ["torrent", expected],
    ]);
    for (const c of calls) expect(c.redirect).toBe("manual");
    // Prowlarr credentials go to Prowlarr only, never to the tracker it redirects to
    const toProwlarr = calls.filter((c) => c.url.hostname === "prowlarr.example.com");
    const toTracker = calls.filter((c) => c.url.hostname === "tracker.example.org");
    expect(toProwlarr.every((c) => c.headers.get("x-api-key") === "prowlarr-key-123")).toBe(true);
    expect(toProwlarr.every((c) => c.headers.get("cf-access-client-id") === "cid.access")).toBe(
      true,
    );
    expect(toTracker).toHaveLength(1);
    expect(toTracker[0]?.headers.get("x-api-key")).toBeNull();
    expect(toTracker[0]?.headers.get("cf-access-client-secret")).toBeNull();
  });

  it("attempts at most `limit` downloads, at most 6 at a time, and tolerates failures", async () => {
    let inFlight = 0;
    let peak = 0;
    const calls = mockFetch(async (req) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      if (req.url.pathname.endsWith("/0")) throw new TypeError("network down");
      return new Response(null, {
        status: 302,
        headers: { location: `magnet:?xt=urn:btih:${req.url.pathname.slice(-1).repeat(40)}` },
      });
    });
    const input = Array.from({ length: 12 }, (_, i) =>
      result({ title: `r${i}`, downloadUrl: `https://idx.example.net/${i % 10}` }),
    );
    const out = await resolveInfoHashes(input, { limit: 9, signal: new AbortController().signal });
    expect(calls).toHaveLength(9);
    expect(peak).toBeLessThanOrEqual(6);
    expect(out.map((r) => r.title)).toEqual(["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8"]);
  });

  it("stops starting downloads once the signal is aborted", async () => {
    const calls = mockFetch(() => new Response(""));
    const ac = new AbortController();
    ac.abort();
    const out = await resolveInfoHashes([result({ downloadUrl: "https://idx.example.net/x" })], {
      limit: 5,
      signal: ac.signal,
    });
    expect(out).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});
