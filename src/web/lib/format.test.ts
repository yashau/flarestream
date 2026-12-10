import { describe, expect, it } from "vite-plus/test";
import { formatBytes, formatCount, formatEpisode, formatRelativeTime } from "./format.ts";

const now = new Date("2026-12-10T12:00:00Z");
const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000).toISOString();

describe("formatRelativeTime", () => {
  it("handles null and garbage", () => {
    expect(formatRelativeTime(null, now)).toBe("never");
    expect(formatRelativeTime("not a date", now)).toBe("—");
  });

  it("says just now under 45 seconds, in both directions", () => {
    expect(formatRelativeTime(ago(10), now)).toBe("just now");
    expect(formatRelativeTime(ago(-30), now)).toBe("just now");
  });

  it("picks the largest fitting unit", () => {
    expect(formatRelativeTime(ago(50), now)).toBe("1 minute ago");
    expect(formatRelativeTime(ago(5 * 60), now)).toBe("5 minutes ago");
    expect(formatRelativeTime(ago(3 * 3600), now)).toBe("3 hours ago");
    expect(formatRelativeTime(ago(24 * 3600), now)).toBe("yesterday");
    expect(formatRelativeTime(ago(3 * 24 * 3600), now)).toBe("3 days ago");
    expect(formatRelativeTime(ago(14 * 24 * 3600), now)).toBe("2 weeks ago");
    expect(formatRelativeTime(ago(400 * 24 * 3600), now)).toBe("last year");
  });

  it("formats the future", () => {
    expect(formatRelativeTime(ago(-2 * 3600), now)).toBe("in 2 hours");
  });
});

describe("formatBytes", () => {
  it("uses binary units with one decimal below 100", () => {
    expect(formatBytes(null)).toBe("—");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(4.25 * 1024 ** 3)).toBe("4.3 GB");
    expect(formatBytes(150 * 1024 ** 3)).toBe("150 GB");
    expect(formatBytes(2 * 1024 ** 4)).toBe("2.0 TB");
  });

  it("rejects negative and non-finite sizes", () => {
    expect(formatBytes(-1)).toBe("—");
    expect(formatBytes(Number.NaN)).toBe("—");
  });
});

describe("formatEpisode", () => {
  it("zero-pads season and episode", () => {
    expect(formatEpisode(1, 2)).toBe("S01E02");
    expect(formatEpisode(12, 105)).toBe("S12E105");
    expect(formatEpisode(3, null)).toBe("S03");
    expect(formatEpisode(null, 4)).toBe("");
  });
});

describe("formatCount", () => {
  it("compacts large numbers", () => {
    expect(formatCount(950)).toBe("950");
    expect(formatCount(12_345)).toBe("12.3K");
  });
});
