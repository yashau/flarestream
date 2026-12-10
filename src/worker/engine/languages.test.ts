import { describe, expect, it } from "vite-plus/test";
import { iso6391 } from "./languages.ts";
import { parseRelease } from "./title.ts";

/** [release name, audio languages, subtitle languages, dubbed] */
type Row = [string, string[], string[], boolean?];

/**
 * Release names as the sources return them (Knaben, Comando, Rutor, AnimeTosho/nekoBT
 * fansub names, RuTracker via Knaben, scene and P2P names).
 */
const ROWS: Row[] = [
  // untagged: nothing is said about the language
  ["Inception.2010.1080p.BluRay.x264-GRP", [], []],
  // ISO-style scene codes
  ["Il Film (2019) 1080p H264 ITA ENG AC3", ["en", "it"], []],
  ["Breaking.Bad.S02E01-13.1080p.NF.WEB-DL.ITA-ENG.DDP5.1.AV1-G66", ["en", "it"], []],
  ["Movie.2020.1080p.BluRay.x264.FRE.GER.SPA", ["fr", "es", "de"], []],
  ["Pelicula 2020 1080p WEB-DL LAT ESP", ["es"], []],
  ["Film.2020.1080p.WEB-DL.SPA.LAT", ["es"], []],
  // Rutor (renamed by the source, "RUS"/"ENG" added from its audio tags)
  ["The Matrix (1999) BDRip 720p | D, P RUS", ["ru"], []],
  [
    "The Matrix: Trilogy (1999-2003) HD-DVDRip-HEVC 1080p от RIPS CLUB | D, P, P2, A, L2, L1 RUS",
    ["ru"],
    [],
  ],
  ["The Matrix (1999) BDRip 720p | D, P, Sub Rus, Eng RUS ENG", ["en", "ru"], ["en", "ru"]],
  // RuTracker names (Cyrillic): Russian audio, subtitle list read as subtitles
  [
    "Дюна: Часть вторая / Dune: Part Two (2024) WEB-DL 1080p | Dub + Original Eng + Sub (Rus, Eng)",
    ["en", "ru"],
    ["en", "ru"],
  ],
  // Comando (Brazilian): "Dual Áudio" + the PT-BR tag the source adds
  ["Matrix (1999) Bluray 1080p Dual Audio PT-BR", ["pt", "multi"], []],
  ["The.Last.of.Us.S02E01.1080p.WEB-DL.DUAL.5.1 PT-BR", ["pt", "multi"], []],
  ["The Shawshank Redemption 1994.DVDRip.Dublado.BR.AVI", ["pt"], []],
  ["Filme 2021 1080p WEB-DL Legendado", [], ["pt"]],
  // French scene: VOSTFR / SUBFRENCH = original audio + French subtitles
  ["Le.Film.2019.VOSTFR.1080p.WEB.x264", [], ["fr"]],
  ["Film.2021.1080p.BluRay.x264.SUBFRENCH", [], ["fr"]],
  ["Le.Film.2019.MULTi.VFF.1080p.BluRay.x264-GROUPE", ["fr", "multi"], []],
  // German scene: "GERMAN DL" = German + original
  ["Dark.S01E01.GERMAN.DL.1080p.WEB.x264", ["de", "multi"], []],
  // anime
  ["[SubsPlease] Sousou no Frieren - 05 (1080p) [ABCD1234].mkv", [], []],
  ["[Erai-raws] Some Anime - 105 [1080p][Multiple Subtitle].mkv", [], ["multi"]],
  [
    "[Judas] Jujutsu Kaisen (Season 2) [1080p][HEVC x265 10bit][Dual-Audio][Multi-Subs]",
    ["multi"],
    ["multi"],
  ],
  ["[EMBER] Frieren - 05 [1080p] [Dual Audio] [WEB] [Eng Subs]", ["multi"], ["en"]],
  ["Spy x Family S01E01 1080p WEB-DL English Dub", ["en"], []],
  // Indian P2P: ESub(s)
  ["Movie 2019 1080p WEB-DL x264 5.1 ESub", [], ["en"]],
  ["Movie.2023.1080p.WEB-DL.Hindi.English.DDP5.1.ESubs-GRP", ["en", "hi"], ["en"]],
  // subtitle phrases never count as audio
  ["Show.S01E01.1080p.WEB.H264-GRP.Multi-Subs", [], ["multi"]],
  ["Film 2020 1080p BluRay x264 [ENG SUB]", [], ["en"]],
  ["Movie (2021) 1080p WEB-DL [Eng Sub] Korean", ["ko"], ["en"]],
  ["Movie.2021.1080p.WEB-DL.KORSUB.x264", [], ["ko"]],
  ["Film 2021 1080p BluRay NLSubs", [], ["nl"]],
  ["Il Film 2021 1080p ITA ENG Sub ITA", ["en", "it"], ["it"]],
  ["Movie 2021 1080p Subbed", [], ["en"]],
  // a dub that names no language: not the original audio, language unknown
  ["Movie 2021 1080p Dubbed", [], [], true],
  // flag emoji
  ["Movie 2020 1080p 🇬🇧 🇷🇺", ["en", "ru"], []],
];

describe("language detection: audio vs subtitles", () => {
  for (const [name, audio, subtitles, dubbed] of ROWS) {
    it(name, () => {
      const p = parseRelease(name);
      expect({ audio: p.languages, subtitles: p.subtitles, dubbed: p.dubbed === true }).toEqual({
        audio,
        subtitles,
        dubbed: dubbed === true,
      });
    });
  }

  it("keeps title words out (The French Connection, a Russian Doll show)", () => {
    expect(parseRelease("The.French.Connection.1971.1080p.BluRay.x264").languages).toEqual([]);
    expect(parseRelease("Russian.Doll.S01E01.1080p.WEB.H264").languages).toEqual([]);
  });

  it("a Ukrainian release in Cyrillic is not also Russian", () => {
    expect(parseRelease("Дюна / Dune (2021) WEB-DL 1080p UKR").languages).toEqual(["uk"]);
  });
});

describe("iso6391", () => {
  it("maps 2- and 3-letter codes", () => {
    expect(["jpn", "eng", "fra", "ger", "kor", "zho", "JA", "pt"].map(iso6391)).toEqual([
      "ja",
      "en",
      "fr",
      "de",
      "ko",
      "zh",
      "ja",
      "pt",
    ]);
    expect([null, "", "xyz", "english film"].map(iso6391)).toEqual([null, null, null, null]);
  });
});
