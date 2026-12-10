import { describe, expect, it } from "vite-plus/test";
import type { MediaMeta } from "../core/types.ts";
import { matchesRequest } from "./match.ts";
import { titleKey } from "./text.ts";
import { parseRelease } from "./title.ts";
import { episodeReq, movieMeta, movieReq, showMeta } from "./testing.ts";

const movie = (name: string, meta: MediaMeta = movieMeta) =>
  matchesRequest(parseRelease(name), meta, movieReq);
const ep = (name: string, s: number, e: number, meta: MediaMeta = showMeta) =>
  matchesRequest(parseRelease(name), meta, episodeReq(s, e));

describe("titleKey", () => {
  it.each([
    ["The Matrix", "matrix"],
    ["Amélie", "amelie"],
    ["Law & Order", "lawandorder"],
    ["Agents of S.H.I.E.L.D.", "agentsofshield"],
    ["S.W.A.T.", "swat"],
    ["Spider-Man: No Way Home", "spidermannowayhome"],
    ["Schindler's List", "schindlerslist"],
    ["9-1-1", "911"],
    ["A Quiet Place", "quietplace"],
  ])("%s -> %s", (input, key) => {
    expect(titleKey(input)).toBe(key);
  });
});

describe("matchesRequest: movies", () => {
  it("matches title and year", () => {
    expect(movie("Inception.2010.1080p.BluRay.x264")).toBe(true);
  });
  it("tolerates year +-1", () => {
    expect(movie("Inception.2011.1080p.BluRay.x264")).toBe(true);
    expect(movie("Inception.2009.1080p.BluRay.x264")).toBe(true);
  });
  it("rejects year off by more than one", () => {
    expect(movie("Inception.2013.1080p.BluRay.x264")).toBe(false);
  });
  it("accepts releases without a year", () => {
    expect(movie("Inception.1080p.BluRay.x264")).toBe(true);
  });
  it("rejects other titles and sequels", () => {
    expect(movie("Inception.Reloaded.2010.1080p")).toBe(false);
    expect(movie("Interstellar.2014.1080p")).toBe(false);
  });
  it("rejects series releases for a movie request", () => {
    expect(movie("Inception.S01E01.1080p")).toBe(false);
    expect(movie("Inception.S01.1080p")).toBe(false);
  });
  it("matches aliases, diacritics, punctuation and articles", () => {
    const meta: MediaMeta = {
      ...movieMeta,
      title: "Amélie",
      aliases: ["Le Fabuleux Destin d'Amélie Poulain"],
      year: 2001,
    };
    expect(movie("Amelie.2001.1080p.BluRay", meta)).toBe(true);
    expect(movie("Le.Fabuleux.Destin.dAmelie.Poulain.2001.1080p", meta)).toBe(true);
    const and: MediaMeta = { ...movieMeta, title: "Fast & Furious", year: 2009 };
    expect(movie("Fast.and.Furious.2009.1080p", and)).toBe(true);
    const the: MediaMeta = { ...movieMeta, title: "The Batman", year: 2022 };
    expect(movie("Batman.2022.2160p.WEB-DL", the)).toBe(true);
  });
  it("handles numbers in titles", () => {
    const m2001: MediaMeta = { ...movieMeta, title: "2001: A Space Odyssey", year: 1968 };
    expect(movie("2001.A.Space.Odyssey.1968.1080p.BluRay", m2001)).toBe(true);
    const br: MediaMeta = { ...movieMeta, title: "Blade Runner 2049", year: 2017 };
    expect(movie("Blade Runner 2049 (2017) [2160p]", br)).toBe(true);
    const ww: MediaMeta = { ...movieMeta, title: "Wonder Woman 1984", year: 2020 };
    expect(movie("Wonder.Woman.1984.1080p.WEB-DL", ww)).toBe(true);
    const wonder: MediaMeta = { ...movieMeta, title: "Wonder Woman", year: 2017 };
    expect(movie("Wonder.Woman.1984.2020.1080p.WEB-DL", wonder)).toBe(false);
  });
  it("matches either half of an AKA title", () => {
    expect(movie("Origen.AKA.Inception.2010.1080p")).toBe(true);
  });
});

describe("matchesRequest: series", () => {
  it("matches the exact episode only", () => {
    expect(ep("Breaking.Bad.S01E02.720p.HDTV", 1, 2)).toBe(true);
    expect(ep("Breaking.Bad.S01E03.720p.HDTV", 1, 2)).toBe(false);
    expect(ep("Breaking.Bad.S02E02.720p.HDTV", 1, 2)).toBe(false);
  });
  it("matches multi-episode releases and ranges", () => {
    expect(ep("Breaking.Bad.S01E02E03.720p", 1, 3)).toBe(true);
    expect(ep("Breaking.Bad.S01E02-E05.720p", 1, 4)).toBe(true);
    expect(ep("Breaking.Bad.S01E02-05.720p", 1, 6)).toBe(false);
  });
  it("matches season packs for any episode of that season", () => {
    expect(ep("Breaking.Bad.S01.1080p.BluRay", 1, 7)).toBe(true);
    expect(ep("Breaking.Bad.S01.1080p.BluRay", 2, 1)).toBe(false);
    expect(ep("Breaking Bad Season 2 1080p", 2, 13)).toBe(true);
  });
  it("matches multi-season packs and complete series", () => {
    expect(ep("Breaking.Bad.S01-S05.1080p.BluRay", 3, 4)).toBe(true);
    expect(ep("Breaking.Bad.S01-S03.1080p.BluRay", 4, 1)).toBe(false);
    expect(ep("Breaking Bad Seasons 1-4 720p", 4, 2)).toBe(true);
    expect(ep("Breaking.Bad.The.Complete.Series.1080p.BluRay", 5, 16)).toBe(true);
  });
  it("rejects movie releases and other shows", () => {
    expect(ep("Breaking.Bad.2008.1080p.BluRay", 1, 1)).toBe(false);
    expect(ep("Better.Call.Saul.S01E01.1080p", 1, 1)).toBe(false);
    expect(ep("El.Camino.A.Breaking.Bad.Movie.2019.1080p", 1, 1)).toBe(false);
  });
  it("handles numeric titles without confusing them with episodes", () => {
    const nine: MediaMeta = { ...showMeta, title: "9-1-1", year: 2018 };
    expect(ep("9-1-1.S05E03.1080p.WEB.h264", 5, 3, nine)).toBe(true);
    const tf: MediaMeta = { ...showMeta, title: "24", year: 2001 };
    expect(ep("24.S02E01.720p.BluRay", 2, 1, tf)).toBe(true);
    expect(ep("24.S02E01.720p.BluRay", 2, 4, tf)).toBe(false);
  });
  it("matches country-suffixed titles", () => {
    const office: MediaMeta = { ...showMeta, title: "The Office", year: 2005 };
    expect(ep("The.Office.US.S05E14.720p.WEB-DL", 5, 14, office)).toBe(true);
    expect(ep("The Office (US) S05E14 720p", 5, 14, office)).toBe(true);
  });
  it("treats episode-only (anime) releases as season 1", () => {
    const anime: MediaMeta = { ...showMeta, title: "Sousou no Frieren", year: 2023 };
    expect(ep("[SubsPlease] Sousou no Frieren - 05 (1080p)", 1, 5, anime)).toBe(true);
    expect(ep("[SubsPlease] Sousou no Frieren - 05 (1080p)", 2, 5, anime)).toBe(false);
  });
  it("accepts absolute-numbered releases when meta.absoluteEpisode is known", () => {
    const anime: MediaMeta = {
      ...showMeta,
      title: "One Piece",
      year: 1999,
      absoluteEpisode: 1100,
    };
    expect(ep("[Group] One Piece - 1100 [1080p]", 21, 50, anime)).toBe(true);
    expect(ep("[Group] One Piece - 1101 [1080p]", 21, 50, anime)).toBe(false);
  });
});
