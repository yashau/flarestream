/**
 * End to end through applyFilters (parse → rules → rank): required / excluded languages and
 * original-language rules, with the release names the live sources produce.
 */
import { describe, expect, it } from "vite-plus/test";
import type { MediaMeta } from "../core/types.ts";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import { applyFilters } from "./filter.ts";
import { candidate, episodeReq, movieMeta, movieReq, profile, titles } from "./testing.ts";

const inception: MediaMeta = { ...movieMeta, originalLanguage: "en" };

const ENGLISH = "Inception.2010.1080p.BluRay.x264-SPARKS";
const RUSSIAN = "Inception (2010) BDRip 1080p | D RUS";
const DUAL_RU_EN = "Inception (2010) BDRip 1080p | D, Original RUS ENG";
const PT_BR_DUAL = "Inception (2010) Bluray 1080p Dual Audio PT-BR";
const PT_BR_DUB = "Inception.2010.1080p.BluRay.Dublado.PT-BR";
const ITALIAN = "Inception.2010.1080p.BluRay.x264.iTALiAN";

const movies = () =>
  [ENGLISH, RUSSIAN, DUAL_RU_EN, PT_BR_DUAL, PT_BR_DUB, ITALIAN].map((n) => candidate(n));

const kept = (p: Partial<FilterProfile>, meta: MediaMeta = inception) =>
  titles(applyFilters(movies(), profile({ sort: ["seeders"], ...p }), movieReq, meta));

describe("language filters end to end", () => {
  it("no language lists keep every release (today's behaviour)", () => {
    expect(kept({})).toEqual([ENGLISH, RUSSIAN, DUAL_RU_EN, PT_BR_DUAL, PT_BR_DUB, ITALIAN]);
  });

  it("required English keeps English, English+Russian and Brazilian dual audio", () => {
    expect(kept({ requiredLanguages: ["en"] })).toEqual([ENGLISH, DUAL_RU_EN, PT_BR_DUAL]);
  });

  it("required 'original' is English here, and Portuguese picks the Brazilian releases", () => {
    expect(kept({ requiredLanguages: ["original"] })).toEqual([ENGLISH, DUAL_RU_EN, PT_BR_DUAL]);
    expect(kept({ requiredLanguages: ["pt"] })).toEqual([PT_BR_DUAL, PT_BR_DUB]);
  });

  it("excluding Russian drops only the Russian-only release; strict drops the dual one too", () => {
    expect(kept({ excludedLanguages: ["ru"] })).toEqual([
      ENGLISH,
      DUAL_RU_EN,
      PT_BR_DUAL,
      PT_BR_DUB,
      ITALIAN,
    ]);
    expect(kept({ excludedLanguages: ["ru"], strictLanguageExclusion: true })).toEqual([
      ENGLISH,
      PT_BR_DUAL,
      PT_BR_DUB,
      ITALIAN,
    ]);
  });

  it("excluding 'multi' drops multi/dual-audio releases", () => {
    expect(kept({ excludedLanguages: ["multi"] })).toEqual([ENGLISH, RUSSIAN, PT_BR_DUB, ITALIAN]);
  });

  it("with no original language known, an untagged release is unknown: kept unless excluded", () => {
    expect(kept({ requiredLanguages: ["ru"] }, movieMeta)).toEqual([ENGLISH, RUSSIAN, DUAL_RU_EN]);
    expect(kept({ excludedLanguages: ["unknown"] }, movieMeta)).toEqual([
      RUSSIAN,
      DUAL_RU_EN,
      PT_BR_DUAL,
      PT_BR_DUB,
      ITALIAN,
    ]);
  });

  it("the default profile has no language rules", () => {
    expect(DEFAULT_FILTERS.requiredLanguages).toBeUndefined();
    expect(DEFAULT_FILTERS.excludedLanguages).toBeUndefined();
    expect(DEFAULT_FILTERS.originalLanguageRules).toBeUndefined();
  });
});

describe("anime end to end: Japanese audio with English subtitles", () => {
  const frieren: MediaMeta = {
    type: "series",
    imdbId: "tt22248376",
    tmdbId: 209867,
    title: "Sousou no Frieren",
    aliases: [],
    year: 2023,
    originalLanguage: "ja",
    animation: true,
  };
  const SUBS = "[SubsPlease] Sousou no Frieren - 05 (1080p) [ABCD1234].mkv";
  const ENG_DUB = "Sousou.no.Frieren.S01E05.2160p.WEB-DL.English.Dub.DDP5.1.H.265-GRP";
  const req = episodeReq(1, 5);

  it("required Japanese keeps the fansub release (Japanese audio), drops the English dub", () => {
    const out = applyFilters(
      [candidate(SUBS), candidate(ENG_DUB)],
      profile({ requiredLanguages: ["ja"] }),
      req,
      frieren,
    );
    expect(titles(out)).toEqual([SUBS]);
  });
});

describe("original-language rules: ranking end to end", () => {
  const frieren: MediaMeta = {
    type: "series",
    imdbId: "tt22248376",
    tmdbId: 209867,
    title: "Sousou no Frieren",
    aliases: [],
    year: 2023,
    originalLanguage: "ja",
    animation: true,
  };
  const JA_EN_SUBS = "[SubsPlease] Sousou no Frieren - 05 (1080p) [ABCD1234].mkv";
  const JA_NO_SUBS_INFO = "Sousou.no.Frieren.S01E05.1080p.WEB-DL.JPN.AAC2.0.H.264-GRP";
  const EN_DUB_4K = "Sousou.no.Frieren.S01E05.2160p.WEB-DL.English.Dub.DDP5.1.H.265-GRP";
  const rules: FilterProfile["originalLanguageRules"] = [
    { whenOriginal: "ja", preferAudio: "original", preferSubtitles: "en" },
  ];
  const sort: FilterProfile["sort"] = ["cached", "resolution", "source", "size"];
  const rank = (p: Partial<FilterProfile>, meta: MediaMeta, names: string[], req = movieReq) =>
    titles(
      applyFilters(
        names.map((n) => candidate(n)),
        profile({ sort, ...p }),
        req,
        meta,
      ),
    );

  it("a JA-audio + EN-sub release outranks a higher-resolution English dub", () => {
    const names = [EN_DUB_4K, JA_NO_SUBS_INFO, JA_EN_SUBS];
    const req = episodeReq(1, 5);
    expect(rank({}, frieren, names, req)).toEqual([EN_DUB_4K, JA_NO_SUBS_INFO, JA_EN_SUBS]);
    expect(rank({ originalLanguageRules: rules }, frieren, names, req)).toEqual([
      JA_EN_SUBS,
      JA_NO_SUBS_INFO,
      EN_DUB_4K,
    ]);
  });

  it("stays below the debrid tier: a cached English dub still beats an uncached JA release", () => {
    const out = applyFilters(
      [candidate(JA_EN_SUBS, { cached: false }), candidate(EN_DUB_4K, { cached: true })],
      profile({ sort, originalLanguageRules: rules }),
      episodeReq(1, 5),
      frieren,
    );
    expect(titles(out)).toEqual([EN_DUB_4K, JA_EN_SUBS]);
  });

  it("does nothing for an English-original film", () => {
    const names = [
      "Inception.2010.1080p.BluRay.x264-SPARKS",
      "Inception.2010.2160p.UHD.BluRay.x265.JPN-GRP",
      "Inception.2010.720p.BluRay.x264.ESub",
    ];
    const without = rank({}, inception, names);
    expect(without).toEqual([names[1], names[0], names[2]]);
    expect(rank({ originalLanguageRules: rules }, inception, names)).toEqual(without);
  });

  it("a 'not English' rule prefers the original audio for any foreign film", () => {
    const amelie: MediaMeta = {
      ...movieMeta,
      title: "Amelie",
      year: 2001,
      originalLanguage: "fr",
    };
    const names = [
      "Amelie.2001.2160p.UHD.BluRay.x265.ENGLISH.DUBBED-GRP",
      "Amelie.2001.1080p.BluRay.x264.FRENCH.ENG.SUBS-GRP",
    ];
    const foreign: FilterProfile["originalLanguageRules"] = [
      { whenOriginal: "not:en", preferAudio: "original", preferSubtitles: "en" },
    ];
    expect(rank({ originalLanguageRules: foreign }, amelie, names)).toEqual([names[1], names[0]]);
  });
});
