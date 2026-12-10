import { describe, expect, it } from "vite-plus/test";
import type { MediaMeta } from "../core/types.ts";
import type { OriginalLanguageRule } from "@shared/filters.ts";
import {
  isAnime,
  languageDropReason,
  matchingRule,
  originalLanguageOf,
  releaseLanguages,
  ruleTier,
} from "./release-languages.ts";
import { candidate, movieMeta, profile } from "./testing.ts";

const english: MediaMeta = { ...movieMeta, originalLanguage: "en" };
const unknownOriginal: MediaMeta = movieMeta;
const frieren: MediaMeta = {
  type: "series",
  imdbId: "tt22248376",
  tmdbId: 209867,
  title: "Frieren: Beyond Journey's End",
  aliases: ["Sousou no Frieren"],
  year: 2023,
  originalLanguage: "ja",
  animation: true,
};

const langs = (name: string, meta: MediaMeta) => releaseLanguages(candidate(name), meta);

describe("originalLanguageOf / isAnime", () => {
  it("uses metadata, else Japanese for a title with anime ids", () => {
    expect(originalLanguageOf(english)).toBe("en");
    expect(originalLanguageOf(unknownOriginal)).toBeNull();
    expect(originalLanguageOf({ ...movieMeta, anilistId: 154587 })).toBe("ja");
  });

  it("anime = anime ids, or Japanese animation", () => {
    expect(isAnime(frieren)).toBe(true);
    expect(isAnime({ ...movieMeta, kitsuId: 1 })).toBe(true);
    expect(isAnime({ ...english, animation: true })).toBe(false);
    expect(isAnime(english)).toBe(false);
  });
});

describe("releaseLanguages", () => {
  it("named audio stays as named; untagged takes the original language", () => {
    expect(langs("Film.2020.1080p.WEB-DL.RUS", english)).toMatchObject({
      audio: ["ru"],
      explicit: true,
      unknown: false,
    });
    expect(langs("Film.2020.1080p.WEB-DL", english)).toMatchObject({
      audio: ["en"],
      explicit: false,
      unknown: false,
    });
  });

  it("untagged with no original language known is unknown", () => {
    expect(langs("Film.2020.1080p.WEB-DL", unknownOriginal)).toMatchObject({
      audio: [],
      unknown: true,
    });
  });

  it("multi/dual audio carries the original language too", () => {
    expect(langs("Matrix (1999) Bluray 1080p Dual Audio PT-BR", english)).toMatchObject({
      audio: ["pt", "en"],
      multi: true,
      explicit: true,
    });
    expect(langs("Film.2020.MULTi.1080p.BluRay", english)).toMatchObject({
      audio: ["en"],
      multi: true,
      explicit: false,
    });
  });

  it("a dub naming no language is unknown, not the original", () => {
    expect(langs("Film 2021 1080p Dubbed", english)).toMatchObject({ audio: [], unknown: true });
  });

  it("anime fansub names and dual audio imply English subtitles, only for anime", () => {
    const fansub = "[SubsPlease] Sousou no Frieren - 05 (1080p) [ABCD1234].mkv";
    expect(langs(fansub, frieren)).toMatchObject({ audio: ["ja"], subtitles: ["en"] });
    expect(langs(fansub, english)).toMatchObject({ audio: ["en"], subtitles: [] });
    expect(langs("Frieren.S01E05.1080p.BluRay.Dual.Audio.x265", frieren)).toMatchObject({
      audio: ["ja"],
      subtitles: ["en"],
    });
    // an English dub from a fansub-style name is not given subtitles it doesn't mention
    expect(langs("[Group] Frieren - 05 [English Dub][1080p]", frieren)).toMatchObject({
      audio: ["en"],
      subtitles: [],
    });
  });
});

describe("languageDropReason", () => {
  const drop = (name: string, meta: MediaMeta, p: Parameters<typeof profile>[0]) =>
    languageDropReason(langs(name, meta), profile(p), meta);

  it("required: keeps a release with one of the languages, drops the rest", () => {
    const p = { requiredLanguages: ["en"] };
    expect(drop("Film.2020.1080p.WEB-DL.ITA-ENG", english, p)).toBeNull();
    expect(drop("Film.2020.1080p.WEB-DL.RUS", english, p)).toBe("missing-language");
    expect(drop("Film.2020.1080p.WEB-DL", english, p)).toBeNull();
  });

  it("required: unknown audio is kept; multi naming nothing matches; 'multi' matches any multi", () => {
    expect(drop("Film.2020.1080p.WEB-DL", unknownOriginal, { requiredLanguages: ["ru"] })).toBe(
      null,
    );
    expect(drop("Film.2020.MULTi.1080p", unknownOriginal, { requiredLanguages: ["ru"] })).toBe(
      null,
    );
    expect(drop("Film.2020.FRENCH.MULTi.1080p", english, { requiredLanguages: ["de"] })).toBe(
      "missing-language",
    );
    expect(
      drop("Film.2020.FRENCH.MULTi.1080p", english, { requiredLanguages: ["de", "multi"] }),
    ).toBeNull();
  });

  it("required 'original' is the title's own language", () => {
    const p = { requiredLanguages: ["original"] };
    expect(drop("[SubsPlease] Sousou no Frieren - 05 (1080p)", frieren, p)).toBeNull();
    expect(drop("Frieren.S01E05.1080p.WEB.ENG.Dub", frieren, p)).toBe("missing-language");
  });

  it("excluded: drops only when every audio language is excluded, unless strict", () => {
    const p = { excludedLanguages: ["ru"] };
    expect(drop("Film.2020.1080p.WEB-DL.RUS", english, p)).toBe("excluded-language");
    expect(drop("Film.2020.1080p.WEB-DL.RUS.ENG", english, p)).toBeNull();
    expect(
      drop("Film.2020.1080p.WEB-DL.RUS.ENG", english, { ...p, strictLanguageExclusion: true }),
    ).toBe("excluded-language");
  });

  it("excluded 'unknown' and 'multi' drop those releases; a bare multi survives codes", () => {
    expect(
      drop("Film.2020.1080p.WEB-DL", unknownOriginal, { excludedLanguages: ["unknown"] }),
    ).toBe("excluded-language");
    expect(drop("Film.2020.1080p.WEB-DL", english, { excludedLanguages: ["unknown"] })).toBeNull();
    expect(drop("Film.2020.MULTi.1080p", english, { excludedLanguages: ["multi"] })).toBe(
      "excluded-language",
    );
    expect(drop("Film.2020.MULTi.1080p", english, { excludedLanguages: ["en"] })).toBeNull();
  });

  it("no lists = no language rule (today's behaviour)", () => {
    expect(drop("Film.2020.1080p.WEB-DL.RUS", english, {})).toBeNull();
  });
});

describe("original-language rules", () => {
  const anime: OriginalLanguageRule = {
    whenOriginal: "ja",
    preferAudio: "original",
    preferSubtitles: "en",
  };
  const foreign: OriginalLanguageRule = {
    whenOriginal: "not:en",
    preferAudio: "original",
    preferSubtitles: "en",
  };

  it("the first rule whose original language matches applies", () => {
    expect(matchingRule([anime, foreign], "ja")).toBe(anime);
    expect(matchingRule([anime, foreign], "ko")).toBe(foreign);
    expect(matchingRule([anime, foreign], "en")).toBeNull();
    expect(matchingRule([foreign], null)).toBeNull();
    const any: OriginalLanguageRule = {
      whenOriginal: "any",
      preferAudio: "en",
      preferSubtitles: null,
    };
    expect(matchingRule([any], null)).toBe(any);
    expect(matchingRule(undefined, "ja")).toBeNull();
  });

  it("tiers: audio + subtitles > audio, subtitles unknown > audio, other subtitles > other", () => {
    const tier = (name: string) => ruleTier(langs(name, frieren), anime, "ja");
    expect(tier("[SubsPlease] Sousou no Frieren - 05 (1080p)")).toBe(3);
    expect(tier("[Erai-raws] Sousou no Frieren - 05 [1080p][Multiple Subtitle]")).toBe(3);
    expect(tier("Frieren.S01E05.1080p.WEB.JPN")).toBe(2);
    expect(tier("Frieren.S01E05.1080p.WEB.JPN.VOSTFR")).toBe(1);
    expect(tier("Frieren.S01E05.2160p.WEB.English.Dub")).toBe(0);
    const noSubs = { ...anime, preferSubtitles: null };
    expect(ruleTier(langs("Frieren.S01E05.1080p.WEB.JPN", frieren), noSubs, "ja")).toBe(3);
  });
});
