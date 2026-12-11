import { describe, expect, it } from "vite-plus/test";
import type { ResolveErrorCode } from "../core/types.ts";
import {
  downloadingVideo,
  noticeStream,
  searchNotice,
  STATUS_VIDEOS,
  statusVideoFor,
  type StatusVideo,
  type StreamNotice,
} from "./status.ts";

const O = "https://stream.example.com";

describe("statusVideoFor", () => {
  it("maps every error code", () => {
    const expected: Record<ResolveErrorCode, StatusVideo> = {
      not_cached: "unavailable",
      no_file: "unavailable",
      blocked: "unavailable",
      uncached_limit: "busy",
      account_limit: "busy",
      rate_limited: "busy",
      no_slot: "noSlot",
      person_limit: "hourlyLimit",
      auth: "invalidKey",
      subscription: "subscription",
      network: "down",
      failed: "error",
      provider: "error",
    };
    for (const [code, video] of Object.entries(expected)) {
      expect(
        statusVideoFor({ status: "error", message: "x", code: code as ResolveErrorCode }),
        code,
      ).toBe(video);
    }
    expect(statusVideoFor({ status: "error", message: "x" })).toBe("error");
  });

  it("picks the progress video, rounded down to the nearest 10%", () => {
    const cases: [number | null, StatusVideo][] = [
      [null, "downloading"],
      [0, "downloading"],
      [9.9, "downloading"],
      [10, "downloading10"],
      [42, "downloading40"],
      [42.7, "downloading40"],
      [89.9, "downloading80"],
      [99.5, "downloading90"],
      [100, "downloading90"],
      [Number.NaN, "downloading"],
    ];
    for (const [progress, video] of cases) {
      expect(downloadingVideo(progress), String(progress)).toBe(video);
      expect(statusVideoFor({ status: "downloading", progress })).toBe(video);
    }
    expect(STATUS_VIDEOS.downloading40).toBe("/status/downloading-40-v1.mp4");
  });

  it("serves versioned files under /status/", () => {
    for (const path of Object.values(STATUS_VIDEOS)) {
      expect(path).toMatch(/^\/status\/[a-z0-9-]+-v\d+\.mp4$/);
    }
    expect(new Set(Object.values(STATUS_VIDEOS)).size).toBe(Object.keys(STATUS_VIDEOS).length);
  });
});

describe("searchNotice", () => {
  const base = { streams: 0, found: 0, provider: "torbox" as const };

  it("says nothing was found when no source had the title", () => {
    expect(searchNotice(base)).toEqual({ kind: "not-found" });
  });

  it("says how many results the filters hid", () => {
    expect(searchNotice({ ...base, found: 37 })).toEqual({ kind: "filtered", found: 37 });
  });

  it("says a cut-short search is still going (for movies too), only when it found nothing yet", () => {
    expect(searchNotice({ ...base, partial: true })).toEqual({ kind: "searching" });
    expect(searchNotice({ ...base, partial: true, movie: true })).toEqual({
      kind: "searching",
      movie: true,
    });
    expect(searchNotice({ ...base, streams: 2, partial: true })).toBeNull();
  });

  it("stays quiet when there are streams and the account is fine", () => {
    expect(searchNotice({ ...base, streams: 3, found: 10 })).toBeNull();
    // a passing availability hiccup with streams left is not worth a row
    expect(searchNotice({ ...base, streams: 3, debridIssue: "network" })).toBeNull();
    expect(searchNotice({ ...base, streams: 3, debridIssue: "rate_limited" })).toBeNull();
  });

  it("explains a debrid problem before 'filtered' or 'not found'", () => {
    for (const code of ["auth", "subscription", "network", "rate_limited", "provider"] as const) {
      expect(searchNotice({ ...base, found: 5, debridIssue: code })).toEqual({
        kind: "debrid",
        code,
        provider: "torbox",
      });
    }
  });

  it("leads even a non-empty list when the key or plan is dead", () => {
    for (const code of ["auth", "subscription"] as const) {
      expect(
        searchNotice({ ...base, streams: 4, debridIssue: code, provider: "realdebrid" }),
      ).toEqual({ kind: "debrid", code, provider: "realdebrid" });
    }
  });
});

describe("noticeStream", () => {
  const row = (n: StreamNotice) => noticeStream(n, O, "FlareStream");

  it("labels each row and plays the matching status video", () => {
    const cases: [StreamNotice, string, StatusVideo][] = [
      [{ kind: "disabled" }, "This addon is switched off", "disabled"],
      [{ kind: "no-account" }, "No working debrid account", "error"],
      [{ kind: "not-found" }, "No streams found", "notFound"],
      [{ kind: "filtered", found: 37 }, "All streams filtered out", "filtered"],
      [{ kind: "debrid", code: "auth", provider: "torbox" }, "TorBox key rejected", "invalidKey"],
      [
        { kind: "debrid", code: "subscription", provider: "realdebrid" },
        "Real-Debrid subscription expired",
        "subscription",
      ],
      [{ kind: "debrid", code: "network", provider: "torbox" }, "TorBox is down", "down"],
      [{ kind: "debrid", code: "rate_limited", provider: "torbox" }, "TorBox is busy", "busy"],
      [{ kind: "debrid", code: "provider", provider: "torbox" }, "TorBox had a problem", "down"],
    ];
    for (const [notice, title, video] of cases) {
      const s = row(notice);
      expect(s.description.split("\n")[0]).toBe(title);
      expect(s.url).toBe(`${O}${STATUS_VIDEOS[video]}`);
      expect(s.name.startsWith("FlareStream\n")).toBe(true);
      // never a binge group: autoplay of the next episode must not pick a status row
      expect(s.behaviorHints?.bingeGroup).toBeUndefined();
    }
  });

  it("says a cut-short first search goes on, and when to reopen", () => {
    expect(row({ kind: "searching" }).description).toBe(
      "First search for this episode\nIt keeps running in the background. Go back and reopen it in about 15 s for the full list.",
    );
    expect(row({ kind: "searching", movie: true }).description).toMatch(
      /^First search for this movie\n/,
    );
    expect(row({ kind: "searching", more: true }).description).toBe(
      "More results are still loading\nReopen in about 15 s for the full list.",
    );
    for (const n of [{ kind: "searching" }, { kind: "searching", more: true }] as const) {
      expect(row(n).name).toBe("FlareStream\nℹ️ Info");
      expect(row(n).url).toBe(`${O}${STATUS_VIDEOS.busy}`);
    }
  });

  it("says how many results the filters hid", () => {
    expect(row({ kind: "filtered", found: 37 }).description).toContain("Found 37 results");
    expect(row({ kind: "filtered", found: 1 }).description).toContain("Found 1 result,");
  });

  it("marks errors and plain information differently", () => {
    expect(row({ kind: "filtered", found: 2 }).name).toBe("FlareStream\nℹ️ Info");
    expect(row({ kind: "not-found" }).name).toBe("FlareStream\nℹ️ Info");
    expect(row({ kind: "debrid", code: "auth", provider: "torbox" }).name).toBe(
      "FlareStream\n⚠️ Error",
    );
  });

  it("keeps every text short", () => {
    const all: StreamNotice[] = [
      { kind: "disabled" },
      { kind: "no-account" },
      { kind: "not-found" },
      { kind: "filtered", found: 1234 },
      ...(
        ["auth", "subscription", "network", "rate_limited", "provider", "account_limit"] as const
      ).map((code): StreamNotice => ({ kind: "debrid", code, provider: "realdebrid" })),
    ];
    for (const n of all) {
      for (const line of row(n).description.split("\n")) expect(line.length).toBeLessThan(100);
    }
  });
});
