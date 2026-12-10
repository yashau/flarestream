import { describe, expect, it } from "vite-plus/test";
import {
  CACHE_MISS_FACTOR,
  checkBatch,
  checkBudget,
  checkSpread,
  poolByRank,
  secondRound,
  UNCHECKED_BUDGET,
  type ListLimits,
} from "./check-select.ts";
import type { Candidate } from "./core/types.ts";
import { candidate } from "./engine/testing.ts";

const LIMITS: ListLimits = { maxResults: 20, maxPerResolution: 5 };
const UNCAPPED: ListLimits = { maxResults: 20, maxPerResolution: 0, maxPerLanguage: 0 };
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
/** the items of `ranked` that are in `picked`, in rank order */
const inRankOrder = (ranked: Candidate[], picked: Candidate[]) =>
  ranked.filter((c) => picked.includes(c));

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
  it("takes releases best first, as many per resolution as its cap can show", () => {
    const r2160 = releases("2160p", 40);
    const r1080 = releases("1080p", 150);
    const r720 = releases("720p", 98);
    const ranked = [...r2160, ...r1080, ...r720];
    const s = checkSpread(ranked, 500, LIMITS, lang);
    const perCap = LIMITS.maxPerResolution * CACHE_MISS_FACTOR;
    expect(s.taken).toEqual([
      ...r2160.slice(0, perCap),
      ...r1080.slice(0, perCap),
      ...r720.slice(0, perCap),
    ]);
    // the rest could not show under the addon's own cap: not checked, and the reason says so
    expect(s.cut.get((r2160[perCap] as Candidate).infoHash)).toBe(
      "#16 at 2160p; enough better 2160p releases are checked to fill its 5 places",
    );
  });

  it("never takes a lower resolution ahead of a better release it could still show", () => {
    const r2160 = releases("2160p", 200);
    const r720 = releases("720p", 200);
    const s = checkSpread([...r2160, ...r720], 120, UNCAPPED, lang);
    // the list's 20 places, a miss margin each, all from the best releases
    expect(s.taken).toEqual(r2160.slice(0, UNCAPPED.maxResults * CACHE_MISS_FACTOR));
    expect(resOf(s.taken)).toEqual({ "2160p": 60 });
    expect(s.cut.get((r720[0] as Candidate).infoHash)).toBe(
      "#1 at 720p; enough better releases are checked to fill the 20 places",
    );
  });

  it("keeps rank order when resolutions interleave", () => {
    const a = releases("1080p", 30);
    const b = releases("2160p", 30);
    // a mixed ranking (another sort key first): 1080p, 2160p, 1080p, 2160p, ...
    const ranked = a.flatMap((c, i) => [c, b[i] as Candidate]);
    const s = checkSpread(ranked, 500, LIMITS, lang);
    expect(s.taken).toEqual(inRankOrder(ranked, s.taken));
    expect(s.taken).toEqual(ranked.slice(0, 30));
  });

  it("stops at the budget, best first", () => {
    const ranked = releases("1080p", 500);
    const s = checkSpread(ranked, 100, { ...UNCAPPED, maxResults: 100 }, lang);
    expect(s.taken).toEqual(ranked.slice(0, 100));
    expect(s.cut.get((ranked[100] as Candidate).infoHash)).toBe(
      "#101 at 1080p; past the 100 releases one cache-check request takes",
    );
  });

  it("skips a capped language once its places can fill, not before", () => {
    const en = releases("1080p", 300);
    const fr = releases("1080p", 20, "FR");
    const limits = { ...UNCAPPED, maxPerLanguage: 2 };
    const s = checkSpread([...en, ...fr], 100, limits, lang);
    expect(s.taken).toEqual([...en.slice(0, 6), ...fr.slice(0, 6)]);
    // without the cap the list fills from the better English releases
    const free = checkSpread([...en, ...fr], 100, UNCAPPED, lang);
    expect(free.taken).toEqual(en.slice(0, 60));
  });

  it("skips a capped source once its places can fill, not before", () => {
    const remux = Array.from({ length: 200 }, (_, i) =>
      candidate(`Film.2020.2160p.BluRay.REMUX-RMX${i}`, { cached: null }),
    );
    const web = releases("2160p", 100);
    const limits = { ...UNCAPPED, maxPerSource: 2 };
    const s = checkSpread([...remux, ...web], 500, limits, lang);
    // two places for REMUX, a miss margin each; the walk goes on to the next source
    expect(s.taken).toEqual([...remux.slice(0, 6), ...web.slice(0, 6)]);
    expect(s.cut.get((remux[6] as Candidate).infoHash)).toBe(
      "#7 at 2160p; enough better REMUX releases are checked to fill its 2 places",
    );
    // without the cap the list fills from the better REMUX releases
    expect(checkSpread([...remux, ...web], 500, UNCAPPED, lang).taken).toEqual(remux.slice(0, 60));
  });

  it("lets releases the account holds or a source says are cached ride and fill their places", () => {
    const held = releases("1080p", 2).map((c) => ({ ...c, inLibrary: true }));
    const said = releases("1080p", 2).map((c) => ({ ...c, result: { ...c.result, cached: true } }));
    const rest = releases("1080p", 200);
    const s = checkSpread([...held, ...said, ...rest], 100, LIMITS, lang);
    expect(s.riding).toEqual([...held, ...said]);
    // four of 1080p's five places are known to fill: one place's worth is checked
    expect(s.taken).toEqual(rest.slice(0, CACHE_MISS_FACTOR));
  });
});

describe("secondRound", () => {
  const checked = (list: Candidate[], cached: boolean) =>
    list.map((c) => ({ ...c, cached }) satisfies Candidate);

  it("asks for a short resolution's next releases, best first", () => {
    const r2160 = releases("2160p", 30);
    const r720 = releases("720p", 60);
    const ranked = [...r2160, ...r720];
    // the first round: 15 of each; 2160p all cached, 720p all uncached
    const done = byHash([
      ...checked(r2160.slice(0, 15), true),
      ...checked(r720.slice(0, 15), false),
    ]);
    const extra = secondRound(ranked, done, 100, LIMITS, true, lang);
    expect(extra).toEqual(r720.slice(15, 15 + LIMITS.maxPerResolution * CACHE_MISS_FACTOR));
  });

  it("asks for a better resolution's open places before a worse one's", () => {
    const r2160 = releases("2160p", 120);
    const r720 = releases("720p", 120);
    // the first round's 60 2160p: ten cached
    const first = r2160.slice(0, 60);
    const done = byHash([...checked(first.slice(0, 10), true), ...checked(first.slice(10), false)]);
    const extra = secondRound([...r2160, ...r720], done, 100, UNCAPPED, true, lang);
    // ten places open, a miss margin each, from the next 2160p
    expect(extra).toEqual(r2160.slice(60, 90));
  });

  it("asks for no more of a source whose capped places are filled", () => {
    const remux = Array.from({ length: 40 }, (_, i) =>
      candidate(`Film.2020.2160p.BluRay.REMUX-RMX${i}`, { cached: null }),
    );
    const web = releases("2160p", 40);
    // the first round: 6 REMUX (2 cached) and 6 WEB-DL (all uncached)
    const done = byHash([
      ...checked(remux.slice(0, 2), true),
      ...checked(remux.slice(2, 6), false),
      ...checked(web.slice(0, 6), false),
    ]);
    const limits = { ...UNCAPPED, maxPerSource: 2 };
    const extra = secondRound([...remux, ...web], done, 100, limits, true, lang);
    // REMUX's two places are filled: only WEB-DL's are asked for
    expect(extra).toEqual(web.slice(6, 12));
  });

  it("stays within one batch", () => {
    const r = releases("1080p", 300);
    const done = byHash(checked(r.slice(0, 10), false));
    expect(secondRound(r, done, 4, LIMITS, true, lang)).toHaveLength(4);
  });

  it("asks nothing when uncached releases are served anyway, or the places are filled", () => {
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

describe("poolByRank", () => {
  it("keeps the best by rank, whatever their resolution", () => {
    const ranked = [...releases("2160p", 150), ...releases("720p", 50)];
    const { kept, cut } = poolByRank(ranked, 99);
    expect(kept).toEqual(ranked.slice(0, 99));
    expect(resOf(kept)).toEqual({ "2160p": 99 });
    expect(cut.get((ranked[99] as Candidate).infoHash)).toBe("#100 by rank; past the pool's 99");
  });

  it("returns a short list as it is", () => {
    const ranked = releases("1080p", 10);
    expect(poolByRank(ranked, 99).kept).toEqual(ranked);
  });
});
