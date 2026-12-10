import { describe, expect, it } from "vite-plus/test";
import {
  CACHE_MISS_FACTOR,
  checkBatch,
  checkBudget,
  checkSpread,
  poolSpread,
  secondRound,
  UNCHECKED_BUDGET,
  type ListLimits,
} from "./check-select.ts";
import type { Candidate } from "./core/types.ts";
import { candidate } from "./engine/testing.ts";

const LIMITS: ListLimits = { maxResults: 20, maxPerResolution: 5 };
/** the language a test release counts under: its group name's prefix */
const lang = (c: Candidate) => (c.result.title.includes("-FR") ? "fr" : "en");

let n = 0;
/** `count` unchecked releases at `res`, best first (callers rank them in this order) */
function releases(res: string, count: number, group = "GRP"): Candidate[] {
  return Array.from({ length: count }, () => {
    n += 1;
    return candidate(`Show.S01E01.${res}.WEB-DL.x264-${group}${n}`, { cached: null });
  });
}
const resOf = (list: Candidate[]) =>
  list.reduce<Record<string, number>>((m, c) => {
    m[c.parsed.resolution] = (m[c.parsed.resolution] ?? 0) + 1;
    return m;
  }, {});
const byHash = (list: Candidate[]) => new Map(list.map((c) => [c.infoHash, c]));

describe("checkBudget", () => {
  it("is one request of the provider's batch, or the unchecked bound", () => {
    expect(checkBatch("torbox")).toBe(500);
    expect(checkBudget("torbox")).toBe(500);
    expect(checkBudget("premiumize")).toBe(100);
    expect(checkBatch("realdebrid")).toBeNull();
    expect(checkBudget("realdebrid")).toBe(UNCHECKED_BUDGET);
    expect(checkBudget("debridlink")).toBe(UNCHECKED_BUDGET);
  });
});

describe("checkSpread", () => {
  it("keeps everything that fits", () => {
    const ranked = [...releases("2160p", 40), ...releases("1080p", 60), ...releases("720p", 30)];
    const s = checkSpread(ranked, 500, LIMITS, lang);
    expect(s.taken).toHaveLength(130);
    expect(s.cut.size).toBe(0);
  });

  it("reserves every resolution's share past a crowded global rank", () => {
    // ranked: 2160p, then 1080p, then 720p; the first 100 by rank would hold no 720p
    const ranked = [...releases("2160p", 40), ...releases("1080p", 150), ...releases("720p", 98)];
    const s = checkSpread(ranked, 100, LIMITS, lang);
    expect(s.taken).toHaveLength(100);
    const per = resOf(s.taken);
    for (const res of ["2160p", "1080p", "720p"]) {
      expect(per[res]).toBeGreaterThanOrEqual(LIMITS.maxPerResolution * CACHE_MISS_FACTOR);
    }
    // within a resolution, by rank
    const taken720 = s.taken.filter((c) => c.parsed.resolution === "720p");
    expect(taken720).toEqual(ranked.filter((c) => c.parsed.resolution === "720p").slice(0, 30));
    // the cut says where and why
    const last = ranked.at(-1) as Candidate;
    expect(s.cut.get(last.infoHash)).toBe(
      "#98 at 720p; not among the 100 checked (33 kept per resolution)",
    );
  });

  it("takes 500 releases of one resolution by rank", () => {
    const ranked = releases("1080p", 500);
    const s = checkSpread(ranked, 100, LIMITS, lang);
    expect(s.taken).toEqual(ranked.slice(0, 100));
    expect(s.cut.size).toBe(400);
  });

  it("with unlimited caps still keeps the share of each resolution and the best overall", () => {
    const ranked = [...releases("2160p", 200), ...releases("720p", 200)];
    const unlimited = { maxResults: 20, maxPerResolution: 0, maxPerLanguage: 0 };
    const s = checkSpread(ranked, 120, unlimited, lang);
    // 720p: its even share (60), 2160p: the best 60 overall, then by rank
    expect(resOf(s.taken)).toEqual({ "2160p": 60, "720p": 60 });
    // the best 60 overall (maxResults × the miss factor) are all in
    expect(ranked.slice(0, 60).every((c) => s.taken.includes(c))).toBe(true);
  });

  it("reserves a capped language's best releases", () => {
    const en = releases("1080p", 300);
    const fr = releases("1080p", 20, "FR");
    const limits = { ...LIMITS, maxPerLanguage: 2 };
    const s = checkSpread([...en, ...fr], 100, limits, lang);
    expect(s.taken.filter((c) => lang(c) === "fr")).toHaveLength(2 * CACHE_MISS_FACTOR);
    // without the cap no French release would make it
    expect(checkSpread([...en, ...fr], 100, LIMITS, lang).taken.some((c) => lang(c) === "fr")).toBe(
      false,
    );
  });

  it("lets releases the account holds or a source says are cached ride outside the budget", () => {
    const held = releases("1080p", 5).map((c) => ({ ...c, inLibrary: true }));
    const said = releases("1080p", 5).map((c) => ({ ...c, result: { ...c.result, cached: true } }));
    const rest = releases("1080p", 200);
    const s = checkSpread([...held, ...said, ...rest], 100, LIMITS, lang);
    expect(s.riding).toEqual([...held, ...said]);
    expect(s.taken).toEqual(rest.slice(0, 100));
  });
});

describe("secondRound", () => {
  const checked = (list: Candidate[], cached: boolean) =>
    list.map((c) => ({ ...c, cached }) satisfies Candidate);

  it("asks for a short resolution's next releases, cap × the miss factor", () => {
    const r2160 = releases("2160p", 30);
    const r720 = releases("720p", 60);
    const ranked = [...r2160, ...r720];
    // all 2160p cached; the first 20 720p checked, all uncached
    const done = byHash([...checked(r2160, true), ...checked(r720.slice(0, 20), false)]);
    const extra = secondRound(ranked, done, 100, LIMITS, true, lang);
    expect(extra).toEqual(r720.slice(20, 20 + LIMITS.maxPerResolution * CACHE_MISS_FACTOR));
  });

  it("stays within one batch", () => {
    const r = releases("1080p", 300);
    const done = byHash(checked(r.slice(0, 10), false));
    expect(secondRound(r, done, 4, LIMITS, true, lang)).toHaveLength(4);
  });

  it("asks nothing when uncached releases are served anyway, or buckets are full", () => {
    const r = releases("1080p", 60);
    const none = byHash(checked(r.slice(0, 20), false));
    expect(secondRound(r, none, 100, LIMITS, false, lang)).toEqual([]);
    const full = byHash(checked(r.slice(0, 20), true));
    expect(secondRound(r, full, 100, LIMITS, true, lang)).toEqual([]);
  });

  it("skips releases without a known hash (resolving one would cost a request)", () => {
    const r = releases("1080p", 30).map((c, i) =>
      i >= 10 ? { ...c, infoHash: `pending:${i}` } : c,
    );
    const done = byHash(checked(r.slice(0, 10), false));
    expect(secondRound(r, done, 100, LIMITS, true, lang)).toEqual([]);
  });
});

describe("poolSpread", () => {
  it("keeps each resolution's share and the rank order", () => {
    const ranked = [...releases("2160p", 150), ...releases("720p", 50)];
    const { kept, cut } = poolSpread(ranked, 99);
    expect(kept).toHaveLength(99);
    expect(resOf(kept)).toEqual({ "2160p": 50, "720p": 49 });
    expect(kept).toEqual(ranked.filter((c) => kept.includes(c)));
    expect(cut.get((ranked.at(-1) as Candidate).infoHash)).toBe(
      "#50 at 720p; not among the pool's 99 (50 kept per resolution)",
    );
  });

  it("returns a short list as it is", () => {
    const ranked = releases("1080p", 10);
    expect(poolSpread(ranked, 99).kept).toEqual(ranked);
  });
});
