import { describe, expect, it } from "vite-plus/test";
import type { MediaMeta, ReleaseDates } from "../core/types.ts";
import { ruleDropReason } from "./filter.ts";
import { notYetReleased, THEATRICAL_ONLY_DAYS } from "./release-gate.ts";
import { candidate, episodeReq, movieMeta, movieReq, profile, showMeta } from "./testing.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const day = (offset: number) => new Date(NOW + offset * 86_400_000).toISOString().slice(0, 10);
const movie = (dates: Partial<ReleaseDates> | null, year = 2026): MediaMeta => ({
  ...movieMeta,
  year,
  ...(dates ? { releaseDates: { theatrical: null, digital: null, primary: null, ...dates } } : {}),
});

describe("notYetReleased: movies", () => {
  const gate = (meta: MediaMeta) => notYetReleased(meta, movieReq, NOW);

  it("follows the digital/physical date when TMDB has one", () => {
    expect(gate(movie({ theatrical: day(-20), digital: day(30) }))).toBe(true);
    expect(gate(movie({ theatrical: day(-60), digital: day(-5) }))).toBe(false);
    // a day early counts as out (time zones)
    expect(gate(movie({ theatrical: day(-40), digital: day(1) }))).toBe(false);
    expect(gate(movie({ digital: day(10) }))).toBe(true);
  });

  it("treats a recent theatrical-only release as not out (likely CAM)", () => {
    expect(gate(movie({ theatrical: day(-14) }))).toBe(true);
    expect(gate(movie({ primary: day(-14) }))).toBe(true);
    expect(gate(movie({ theatrical: day(45) }))).toBe(true);
  });

  it("assumes a gap in TMDB's data once the theatrical release is old", () => {
    expect(gate(movie({ theatrical: day(-THEATRICAL_ONLY_DAYS - 1) }))).toBe(false);
    // an old film whose only listed home release is a future 4K disc
    expect(gate(movie({ theatrical: "1985-07-03", digital: day(90) }, 1985))).toBe(false);
  });

  it("never hides without dates, except for a release year still ahead", () => {
    expect(gate(movie(null))).toBe(false);
    expect(gate(movie(null, 2027))).toBe(true);
    expect(gate({ ...movieMeta, year: null })).toBe(false);
  });
});

describe("notYetReleased: episodes", () => {
  it("uses the episode's own air date when TVDB has it", () => {
    expect(notYetReleased({ ...showMeta, episodeAirDate: day(7) }, episodeReq(2, 3), NOW)).toBe(
      true,
    );
    expect(notYetReleased({ ...showMeta, episodeAirDate: day(-1) }, episodeReq(2, 3), NOW)).toBe(
      false,
    );
  });

  it("hides the next scheduled episode and everything after it", () => {
    const meta = { ...showMeta, nextEpisode: { season: 2, episode: 5, airDate: day(3) } };
    expect(notYetReleased(meta, episodeReq(2, 4), NOW)).toBe(false);
    expect(notYetReleased(meta, episodeReq(2, 5), NOW)).toBe(true);
    expect(notYetReleased(meta, episodeReq(2, 9), NOW)).toBe(true);
    expect(notYetReleased(meta, episodeReq(3, 1), NOW)).toBe(true);
    expect(notYetReleased(meta, episodeReq(1, 9), NOW)).toBe(false);
  });

  it("ignores a stale next episode whose date has passed, and unknown dates", () => {
    const stale = { ...showMeta, nextEpisode: { season: 2, episode: 5, airDate: day(-3) } };
    expect(notYetReleased(stale, episodeReq(2, 7), NOW)).toBe(false);
    expect(notYetReleased(showMeta, episodeReq(9, 1), NOW)).toBe(false);
  });
});

describe("hideUnreleased in the filter rules", () => {
  const meta = movie({ theatrical: day(-10) });
  const cam = candidate("Inception.2010.HDCAM.x264-GRP");

  it("is opt-in", () => {
    expect(ruleDropReason(cam, profile(), movieReq, meta, NOW)).toBeNull();
    expect(ruleDropReason(cam, profile({ hideUnreleased: true }), movieReq, meta, NOW)).toBe(
      "unreleased",
    );
  });

  it("keeps what is already in the person's library", () => {
    const mine = { ...cam, inLibrary: true };
    expect(ruleDropReason(mine, profile({ hideUnreleased: true }), movieReq, meta, NOW)).toBeNull();
  });
});
