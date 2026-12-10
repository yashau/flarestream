import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { json, mockFetch } from "../sources/fetch-mock.ts";
import { parseCheckcached, torrentFiles, videoHashOf } from "./torbox-api.ts";
import { createTorboxProvider } from "./torbox.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const H1 = "c".repeat(40);
const OSH = "8e245d9679d31e12";

describe("TorBox videoHash (opensubtitles_hash)", () => {
  it("accepts a 64-bit hex hash, lower-cased and left-padded to 16 digits", () => {
    expect(videoHashOf(OSH)).toBe(OSH);
    expect(videoHashOf(OSH.toUpperCase())).toBe(OSH);
    expect(videoHashOf("e245d9679d31e12")).toBe("0e245d9679d31e12");
  });

  it("rejects anything else", () => {
    for (const bad of [null, undefined, "", "0000000000000000", "8e245d9679d31e12a", "xyz", 12]) {
      expect(videoHashOf(bad)).toBeUndefined();
    }
  });

  it("keeps the hash of each checkcached file; files without one have no field", () => {
    const files = parseCheckcached([
      {
        hash: H1.toUpperCase(),
        files: [
          { name: "Pack/a.mkv", size: 10, opensubtitles_hash: OSH },
          { name: "Pack/b.mkv", size: 11, opensubtitles_hash: null },
          { name: "Pack/c.nfo", size: 1 },
        ],
      },
    ]).get(H1);
    expect(files).toEqual([
      { id: "0", name: "a.mkv", sizeBytes: 10, videoHash: OSH },
      { id: "1", name: "b.mkv", sizeBytes: 11 },
      { id: "2", name: "c.nfo", sizeBytes: 1 },
    ]);
  });

  it("keeps the hash of each mylist file", () => {
    const files = torrentFiles({
      id: 1,
      files: [
        { id: 5, name: "Show/E01.mkv", size: 100, opensubtitles_hash: OSH },
        { id: 6, name: "Show/E02.mkv", size: 100, opensubtitles_hash: null },
      ],
    });
    expect(files).toEqual([
      { id: "5", name: "E01.mkv", sizeBytes: 100, videoHash: OSH },
      { id: "6", name: "E02.mkv", sizeBytes: 100 },
    ]);
  });

  it("reaches the availability answer", async () => {
    mockFetch(() =>
      json({
        success: true,
        error: null,
        detail: "ok",
        data: [
          {
            hash: H1,
            files: [{ id: 0, name: "Movie/Movie.mkv", size: 5, opensubtitles_hash: OSH }],
          },
        ],
      }),
    );
    const selectFile = () => null;
    const res = await createTorboxProvider("tb-key-0001", { selectFile }).checkAvailability([H1]);
    expect(res.get(H1)?.files).toEqual([
      { id: "0", name: "Movie.mkv", sizeBytes: 5, videoHash: OSH },
    ]);
  });
});
