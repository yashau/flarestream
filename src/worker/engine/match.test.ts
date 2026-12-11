import { describe, expect, it } from "vite-plus/test";
import type { MediaMeta } from "../core/types.ts";
import { matchesRequest, similarKeys } from "./match.ts";
import { editDistance, similarity, titleKey } from "./text.ts";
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
  it("keeps absolute episode numbers apart from resolutions and batch ranges", () => {
    const op: MediaMeta = { ...showMeta, title: "One Piece", year: 1999, absoluteEpisode: 1080 };
    expect(ep("[Erai-raws] One Piece - 1080 [720p][Multiple Subtitle]", 21, 30, op)).toBe(true);
    expect(ep("[Group] One Piece - 1071-1080 [1080p]", 21, 30, op)).toBe(true);
    // "1080p" is a resolution, not episode 1080: no episode info, not a series release
    expect(ep("[Group] One Piece - 1080p", 21, 30, op)).toBe(false);
    expect(ep("[Group] One Piece - 1081 [1080p]", 21, 30, op)).toBe(false);
  });
  it("matches later-season anime by absolute number or explicit season, not by the bare number", () => {
    const anime: MediaMeta = { ...showMeta, title: "Show", year: 2020, absoluteEpisode: 17 };
    expect(ep("[Group] Show - 17 [1080p]", 2, 5, anime)).toBe(true);
    expect(ep("[Group] Show S2 - 05 [1080p]", 2, 5, anime)).toBe(true);
    expect(ep("[Group] Show 2nd Season - 05 [1080p]", 2, 5, anime)).toBe(true);
    expect(ep("[Group] Show 2nd Season - 06 [1080p]", 2, 5, anime)).toBe(false);
    expect(ep("[Group] Show - 05 [1080p]", 2, 5, anime)).toBe(false);
    expect(ep("[Group] Show [1080p] [Batch]", 2, 5, anime)).toBe(true);
  });
});

describe("similarity", () => {
  it("computes edit distance and ratio", () => {
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("", "abc")).toBe(3);
    expect(editDistance("same", "same")).toBe(0);
    expect(similarity("abcdefghij", "abcdefghix")).toBeCloseTo(0.9);
    expect(similarity("", "")).toBe(1);
  });
  it("accepts small typos but guards numbers and short keys", () => {
    expect(similarKeys("theshawshankredemption", "shawshankredemption")).toBe(true);
    expect(similarKeys("toystory2", "toystory3")).toBe(false);
    expect(similarKeys("inception", "inception2")).toBe(false);
    expect(similarKeys("up", "us")).toBe(false);
    expect(similarKeys("breakingbad", "bettercallsaul")).toBe(false);
  });
});

describe("matchesRequest: fuzzy titles and multi-title names", () => {
  it("matches a misspelt release title against the title or any alias", () => {
    const meta: MediaMeta = {
      ...movieMeta,
      title: "The Shawshank Redemption",
      aliases: ["Die Verurteilten"],
      year: 1994,
    };
    expect(movie("The.Shawshank.Redemtion.1994.1080p.BluRay", meta)).toBe(true);
    expect(movie("Die.Verurteilen.1994.1080p.BluRay", meta)).toBe(true);
    expect(movie("The.Shawshank.Redemption.2.1994.1080p", meta)).toBe(false);
  });
  it("does not fuzzy-match sequels or different films", () => {
    const meta: MediaMeta = { ...movieMeta, title: "Toy Story 2", year: 1999 };
    expect(movie("Toy.Story.3.1999.1080p", meta)).toBe(false);
    expect(movie("Toy.Story.1999.1080p", meta)).toBe(false);
  });
  it("splits multi-title names on '/' and tries each part", () => {
    const meta: MediaMeta = { ...movieMeta, title: "Spirited Away", year: 2001 };
    expect(movie("Sen to Chihiro no Kamikakushi / Spirited Away 2001 1080p BluRay", meta)).toBe(
      true,
    );
    const ru: MediaMeta = { ...showMeta, title: "Breaking Bad", year: 2008 };
    expect(ep("Во все тяжкие / Breaking Bad S01E02 1080p", 1, 2, ru)).toBe(true);
  });
});

describe("matchesRequest: series years", () => {
  const dw: MediaMeta = { ...showMeta, title: "Doctor Who", year: 2005 };
  it("rejects a release year older than the show (minus one)", () => {
    expect(ep("Doctor.Who.1963.S01E01.DVDRip", 1, 1, dw)).toBe(false);
    expect(ep("Doctor.Who.2004.S01E01.1080p", 1, 1, dw)).toBe(true);
  });
  it("accepts the show's year, later years and missing years", () => {
    expect(ep("Doctor.Who.2005.S01E01.1080p", 1, 1, dw)).toBe(true);
    expect(ep("Doctor.Who.2008.S04E01.1080p", 4, 1, dw)).toBe(true);
    expect(ep("Doctor.Who.S01E01.1080p", 1, 1, dw)).toBe(true);
  });
});

describe("matchesRequest: packs", () => {
  it("drops packs whose season list lacks the requested season", () => {
    expect(ep("Breaking.Bad.S01.S02.S04.1080p", 3, 1)).toBe(false);
    expect(ep("Breaking.Bad.Complete.Series.S01-S04.1080p", 5, 1)).toBe(false);
    expect(ep("Breaking Bad Seasons 1-4 720p", 5, 1)).toBe(false);
  });
  it("keeps season-less complete packs for any season", () => {
    expect(ep("Breaking.Bad.COMPLETE.1080p.BluRay", 5, 16)).toBe(true);
    expect(ep("Breaking.Bad.The.Complete.Series.1080p", 1, 1)).toBe(true);
  });
});

describe("matchesRequest: daily shows by air date", () => {
  const daily: MediaMeta = {
    ...showMeta,
    title: "The Daily Show",
    year: 1996,
    airDate: "2024-01-15",
  };
  it("matches the release with the requested air date only", () => {
    expect(ep("The.Daily.Show.2024.01.15.Guest.Name.1080p.WEB.h264", 29, 10, daily)).toBe(true);
    expect(ep("The.Daily.Show.2024.01.16.Guest.Name.1080p.WEB.h264", 29, 10, daily)).toBe(false);
  });
  it("rejects dated releases when the air date is unknown", () => {
    const noDate: MediaMeta = { ...daily, airDate: null };
    expect(ep("The.Daily.Show.2024.01.15.1080p.WEB", 29, 10, noDate)).toBe(false);
  });
  it("never offers a dated episode for a movie request", () => {
    const movieDaily: MediaMeta = { ...movieMeta, title: "The Daily Show", year: 2024 };
    expect(movie("The.Daily.Show.2024.01.15.1080p.WEB", movieDaily)).toBe(false);
  });
});

describe("matchesRequest: the episodes a pack states (Reacher S04E08)", () => {
  const reacher: MediaMeta = { ...showMeta, title: "Reacher", year: 2022 };
  const site = "【高清剧集网发布 www.DDHDTV.com】侠探杰克.第四季";
  const tail = "[简繁英字幕].Reacher.S04.2160p.AMZN.WEB-DL.DDP.5.1.Atmos-ADWeb";
  it("drops a [第01-03集] pack for E08 and keeps it for E02", () => {
    expect(ep(`${site}[第01-03集]${tail}`, 4, 8, reacher)).toBe(false);
    expect(ep(`${site}[第01-03集]${tail}`, 4, 2, reacher)).toBe(true);
  });
  it("keeps the whole-season [全8集] and the [第06-08集] packs for E08", () => {
    expect(ep(`${site}[全8集]${tail}`, 4, 8, reacher)).toBe(true);
    expect(ep(`${site}[第06-08集]${tail}`, 4, 8, reacher)).toBe(true);
  });
  it("drops Latin ranges that end before E08", () => {
    expect(ep("Reacher.S04E01-E03.2160p.WEB-DL", 4, 8, reacher)).toBe(false);
    expect(ep("Reacher.S04EP01-EP03.2160p.WEB-DL", 4, 8, reacher)).toBe(false);
    expect(ep("Reacher S04 Episodes 1-3 2160p", 4, 8, reacher)).toBe(false);
    expect(ep("Reacher.S04E06-E08.2160p.WEB-DL", 4, 8, reacher)).toBe(true);
  });
});
