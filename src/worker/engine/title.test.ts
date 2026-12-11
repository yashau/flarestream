import { describe, expect, it } from "vite-plus/test";
import type { ParsedRelease } from "../core/types.ts";
import { parseRelease } from "./title.ts";

type Case = [name: string, expected: Partial<ParsedRelease>];

const movies: Case[] = [
  [
    "The.Matrix.1999.2160p.UHD.BluRay.REMUX.HDR.HEVC.TrueHD.7.1.Atmos-FGT",
    {
      title: "The Matrix",
      year: 1999,
      resolution: "2160p",
      source: "remux",
      codec: "hevc",
      visual: ["hdr"],
      audio: ["atmos", "truehd"],
      channels: "7.1",
      group: "FGT",
      seasons: [],
      episodes: [],
      isPack: false,
    },
  ],
  [
    "2001.A.Space.Odyssey.1968.1080p.BluRay.x264-AMIABLE",
    { title: "2001 A Space Odyssey", year: 1968, source: "bluray", codec: "avc", group: "AMIABLE" },
  ],
  [
    "Blade Runner 2049 (2017) [2160p] [4K] [BluRay] [5.1] [YTS.MX]",
    { title: "Blade Runner 2049", year: 2017, resolution: "2160p", channels: "5.1" },
  ],
  [
    "Blade.Runner.2049.2017.1080p.WEB-DL.DD5.1.H264-FGT",
    { title: "Blade Runner 2049", year: 2017 },
  ],
  ["1917.2019.1080p.BluRay.x265-RARBG", { title: "1917", year: 2019, codec: "hevc" }],
  [
    "2012.2009.720p.BrRip.x264-YIFY",
    { title: "2012", year: 2009, resolution: "720p", source: "bluray" },
  ],
  [
    "Wonder.Woman.1984.2020.2160p.WEB-DL.DV.HDR10.DDP5.1.Atmos-EVO",
    {
      title: "Wonder Woman 1984",
      year: 2020,
      visual: ["dv", "hdr10"],
      audio: ["atmos", "ddp"],
      channels: "5.1",
    },
  ],
  [
    "Dune.Part.Two.2024.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR10+.H.265-FLUX",
    {
      title: "Dune Part Two",
      year: 2024,
      source: "webdl",
      codec: "hevc",
      visual: ["dv", "hdr10plus"],
      group: "FLUX",
    },
  ],
  [
    "Oppenheimer.2023.2160p.UHD.BluRay.x265.10bit.HDR.DTS-HD.MA.5.1-SWTYBLZ",
    {
      title: "Oppenheimer",
      source: "bluray",
      visual: ["hdr", "10bit"],
      audio: ["dtshdma"],
      channels: "5.1",
    },
  ],
  [
    "Inception.2010.1080p.BluRay.DTS-X.7.1.x264",
    { title: "Inception", audio: ["dtsx"], channels: "7.1", codec: "avc" },
  ],
  [
    "Interstellar 2014 1080p BluRay DTS x264",
    { title: "Interstellar", audio: ["dts"], codec: "avc" },
  ],
  [
    "The.French.Connection.1971.1080p.BluRay.x264-GROUP",
    { title: "The French Connection", languages: [] },
  ],
  [
    "A.Complete.Unknown.2024.1080p.WEBRip.x264.AAC5.1-YTS",
    {
      title: "A Complete Unknown",
      isComplete: false,
      isPack: false,
      source: "webrip",
      audio: ["aac"],
      channels: "5.1",
    },
  ],
  [
    "Charlottes.Web.2006.720p.HDTV.x264",
    { title: "Charlottes Web", source: "hdtv", resolution: "720p" },
  ],
  ["Step.Up.3D.2010.1080p.BluRay.Half-SBS.x264", { title: "Step Up 3D", visual: ["3d"] }],
  ["Avatar.2009.1080p.3D.HSBS.BluRay.x264", { title: "Avatar", visual: ["3d"] }],
  ["Movie.Name.2023.HDCAM.x264-GRP", { title: "Movie Name", source: "cam" }],
  ["Movie.Name.2023.HDTS.x264", { source: "telesync" }],
  ["Movie.Name.2023.720p.TS.x264", { source: "telesync" }],
  ["Movie.Name.2023.DVDSCR.XviD", { source: "screener", codec: "xvid" }],
  ["Movie.Name.2023.R5.LiNE.XviD-GRP", { source: "screener", title: "Movie Name" }],
  ["Movie.Name.2023.DVDR5.x264", { source: "screener" }],
  ["Movie.Name.2023.720p.HDTC.x264", { source: "telesync" }],
  ["Movie.Name.2023.TC.x264", { source: "telesync" }],
  ["Movie.Name.2023.WORKPRINT.XviD", { source: "cam" }],
  ["Old.Movie.1985.DVDRip.XviD.AC3", { title: "Old Movie", source: "dvd", audio: ["dd"] }],
  ["Some.Film.2018.1080p.BDRip.x264", { source: "bluray" }],
  [
    "Some.Film.2018.1080p.AMZN.WEBRip.DDP5.1.x264-NTb",
    { source: "webrip", audio: ["ddp"], group: "NTb" },
  ],
  ["Some.Film.2018.1080p.WEB.H264-GRP", { source: "webdl", codec: "avc" }],
  ["Some.Film.2018.1920x1080.WEB-DL.AVC", { resolution: "1080p", codec: "avc" }],
  [
    "Some.Film.2018.1920x800.BluRay.AV1.Opus",
    { resolution: "1080p", codec: "av1", audio: ["opus"] },
  ],
  ["Some.Film.2018.4K.HDR.WEB-DL", { resolution: "2160p", visual: ["hdr"] }],
  ["Some.Film.2018.1080p.UHD.BluRay.x265", { resolution: "1080p", source: "bluray" }],
  ["Some.Film.2018.1080p.BluRay.VC-1.LPCM", { codec: "vc1" }],
  [
    "Some.Film.2018.1080i.BluRay.MPEG-2.DD5.1",
    { resolution: "1080p", codec: "mpeg2", audio: ["dd"] },
  ],
  ["Some.Film.2018.2160p.WEB-DL.DoVi.x265", { visual: ["dv"] }],
  ["Some.Film.2018.2160p.WEB-DL.Dolby.Vision.HDR10Plus.HEVC", { visual: ["dv", "hdr10plus"] }],
  ["Some.Film.2018.2160p.HLG.HDTV.HEVC", { visual: ["hlg"], source: "hdtv" }],
  ["Some.Film.2018.1080p.WEB-DL.DD+5.1.H.264", { audio: ["ddp"], channels: "5.1" }],
  ["Some.Film.2018.1080p.WEB-DL.EAC3.2.0.x264", { audio: ["ddp"], channels: "2.0" }],
  ["Some.Film.2018.1080p.BluRay.FLAC.2.0.x264", { audio: ["flac"], channels: "2.0" }],
  ["Some.Film.2018.720p.WEBRip.MP3.x264", { audio: ["mp3"] }],
  ["Some.Film.2018.1080p.BluRay.6CH.x265", { channels: "5.1" }],
  ["Some.Film.2018.1080p.BluRay.x264.10bit", { channels: null, visual: ["10bit"] }],
  [
    "Le.Film.2019.MULTi.VFF.1080p.BluRay.x264-GROUPE",
    { title: "Le Film", languages: ["fr", "multi"], group: "GROUPE" },
  ],
  ["Le.Film.2019.VOSTFR.1080p.WEB.x264", { languages: [], subtitles: ["fr"] }],
  ["Le.Film.2019.TRUEFRENCH.720p.HDRip", { title: "Le Film", languages: ["fr"], source: "webrip" }],
  ["Il.Film.2019.iTALiAN.1080p.WEB-DL", { languages: ["it"] }],
  ["Il Film (2019) 1080p H264 ITA ENG AC3", { languages: ["en", "it"], audio: ["dd"] }],
  ["Il.Film.2019.1080p.WEB-DL.ITA-ENG", { languages: ["en", "it"], group: null }],
  [
    "Hindi.Movie.2022.1080p.WEB-DL.Hindi.Tamil.Telugu.DD5.1",
    { title: "Hindi Movie", languages: ["hi", "ta", "te"] },
  ],
  ["Anime.Movie.2020.1080p.BluRay.Dual.Audio.x265", { languages: ["multi"] }],
  ["Película.2020.1080p.WEB-DL.Castellano.Latino", { title: "Película", languages: ["es"] }],
  ["Movie.2019.1080p.BluRay.x264.Sample", { isExtra: true }],
  ["Movie.2019.1080p.BluRay.x264-sample", { isExtra: true }],
  ["sample.mkv", { isExtra: true }],
  ["Movie.2019.Featurette.1080p.WEB", { isExtra: true }],
  ["Movie.2019.1080p.BluRay.x264-GRP[rarbg]", { group: "GRP", isExtra: false }],
  ["www.UIndex.org - Movie.2019.1080p.WEB-DL", { title: "Movie", year: 2019 }],
  [
    "Movie Without Tags",
    { title: "Movie Without Tags", year: null, resolution: "unknown", source: "unknown" },
  ],
  ["Spider-Man.No.Way.Home.2021.1080p.WEB-DL", { title: "Spider-Man No Way Home", group: null }],
];

const episodes: Case[] = [
  [
    "Breaking.Bad.S01E02.720p.HDTV.x264-CTU",
    {
      title: "Breaking Bad",
      seasons: [1],
      episodes: [2],
      isPack: false,
      resolution: "720p",
      group: "CTU",
    },
  ],
  ["Show.Name.S01E02E03.1080p.WEB.h264", { title: "Show Name", seasons: [1], episodes: [2, 3] }],
  ["Show.Name.S01E02-E05.1080p.WEB.h264", { seasons: [1], episodes: [2, 3, 4, 5] }],
  ["Show.Name.S01E02-05.1080p.WEB.h264", { seasons: [1], episodes: [2, 3, 4, 5] }],
  ["Show Name 1x02 HDTV", { title: "Show Name", seasons: [1], episodes: [2] }],
  ["Show Name 2x05-06 HDTV", { seasons: [2], episodes: [5, 6] }],
  ["9-1-1.S05E03.1080p.WEB.h264-GGEZ", { title: "9-1-1", seasons: [5], episodes: [3] }],
  ["24.S02E01.720p.BluRay.x264", { title: "24", seasons: [2], episodes: [1], year: null }],
  [
    "The.100.S03E07.1080p.WEB-DL.DD5.1.H.264",
    { title: "The 100", seasons: [3], episodes: [7], channels: "5.1" },
  ],
  ["1923.S01E01.2160p.WEB.H265", { title: "1923", year: null, seasons: [1], episodes: [1] }],
  [
    "Doctor.Who.2005.S01E01.1080p.BluRay.x264",
    { title: "Doctor Who", year: 2005, seasons: [1], episodes: [1] },
  ],
  ["The.Office.US.S05E14.720p.WEB-DL", { title: "The Office US", seasons: [5], episodes: [14] }],
  ["The Office (US) S01E01 1080p", { title: "The Office", seasons: [1], episodes: [1] }],
  [
    "Mr.Robot.S01E01.eps1.0_hellofriend.mov.1080p.WEB-DL",
    { title: "Mr Robot", seasons: [1], episodes: [1], channels: null },
  ],
  [
    "Agents.of.S.H.I.E.L.D.S07E13.1080p.WEB.x264",
    { title: "Agents of S H I E L D", seasons: [7], episodes: [13] },
  ],
  [
    "Trailer.Park.Boys.S01E01.DVDRip.XviD",
    { title: "Trailer Park Boys", isExtra: false, source: "dvd" },
  ],
  ["Extras.S01E01.720p.BluRay.x264", { title: "Extras", isExtra: false }],
  ["Show.S01.E05.1080p.WEB", { seasons: [1], episodes: [5] }],
  ["Show Season 2 Episode 5 1080p", { title: "Show", seasons: [2], episodes: [5] }],
  ["Show.E05.1080p.WEB", { title: "Show", seasons: [], episodes: [5], isPack: false }],
  [
    "Show.Name.S03E10.Ep.Title.With.264.Numbers.1080p.x265",
    { seasons: [3], episodes: [10], codec: "hevc" },
  ],
  ["Show.S01E05.1080p.H.265.DDP5.1", { seasons: [1], episodes: [5], codec: "hevc" }],
  [
    "House.of.the.Dragon.S02E01.2160p.MAX.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265-FLUX",
    { title: "House of the Dragon", visual: ["dv", "hdr"], seasons: [2], episodes: [1] },
  ],
  [
    "La.Casa.de.Papel.S01E01.SPANISH.1080p.NF.WEB-DL",
    { title: "La Casa de Papel", languages: ["es"], source: "webdl" },
  ],
  ["Serie.Cap.101.HDTV.Castellano", { title: "Serie", seasons: [1], episodes: [1] }],
  [
    "Dark.S01E01.GERMAN.DL.1080p.WEB.x264",
    { title: "Dark", languages: ["de", "multi"], group: null },
  ],
];

const packs: Case[] = [
  [
    "Breaking.Bad.S01.1080p.BluRay.x264-ROVERS",
    { title: "Breaking Bad", seasons: [1], episodes: [], isPack: true, isComplete: false },
  ],
  ["Show.Name.S01-S03.1080p.BluRay.x265", { title: "Show Name", seasons: [1, 2, 3], isPack: true }],
  ["Show.Name.S01.S02.S03.1080p.WEB-DL", { title: "Show Name", seasons: [1, 2, 3], isPack: true }],
  [
    "Show Name Season 1 1080p WEB-DL",
    { title: "Show Name", seasons: [1], episodes: [], isPack: true },
  ],
  ["Show Name Seasons 1-4 720p", { title: "Show Name", seasons: [1, 2, 3, 4], isPack: true }],
  ["Show Name Seasons 1 to 3 1080p", { seasons: [1, 2, 3] }],
  [
    "Show Name Season 1 Complete 1080p",
    { title: "Show Name", seasons: [1], isPack: true, isComplete: false },
  ],
  [
    "Show Name - Complete Series 1080p",
    { title: "Show Name", seasons: [], isPack: true, isComplete: true },
  ],
  [
    "Friends.The.Complete.Series.1994-2004.1080p.BluRay.x265",
    { title: "Friends", year: 1994, isComplete: true, isPack: true },
  ],
  ["Show.Name.COMPLETE.1080p.WEB-DL", { title: "Show Name", isComplete: true, isPack: true }],
  ["Show.Name.S01.COMPLETE.1080p.WEB-DL", { seasons: [1], isComplete: false, isPack: true }],
  ["Show.Name.Complete.Series.S01-S05.720p", { seasons: [1, 2, 3, 4, 5], isComplete: true }],
  ["Show.Name.S01.Part.2.1080p.NF.WEB-DL", { title: "Show Name", seasons: [1], isPack: true }],
  ["Show Name S02 2160p DV HDR10 WEB-DL", { seasons: [2], visual: ["dv", "hdr10"] }],
  ["Show Name 2nd Season 1080p", { seasons: [2], isPack: true }],
  ["Show Name Season One 1080p", { seasons: [1], isPack: true }],
  ["Show.Name.Saison.2.FRENCH.1080p", { title: "Show Name", seasons: [2], languages: ["fr"] }],
  ["Show Name Temporada 3 1080p Castellano", { seasons: [3], languages: ["es"] }],
  [
    "Show Name (2019) Season 1-2 S01-S02 1080p",
    { title: "Show Name", year: 2019, seasons: [1, 2] },
  ],
];

const anime: Case[] = [
  [
    "[SubsPlease] Sousou no Frieren - 05 (1080p) [ABCD1234].mkv",
    {
      title: "Sousou no Frieren",
      group: "SubsPlease",
      seasons: [],
      episodes: [5],
      resolution: "1080p",
    },
  ],
  [
    "[Erai-raws] Some Anime - 105 [1080p][Multiple Subtitle].mkv",
    { title: "Some Anime", group: "Erai-raws", episodes: [105], languages: [] },
  ],
  [
    "[Group] Title - 01 ~ 12 [1080p]",
    { title: "Title", episodes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
  ],
  [
    "[Group] Title (01-12) [1080p] [Batch]",
    { title: "Title", episodes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
  ],
  [
    "[Group] Title S2 - 05 [1080p HEVC]",
    { title: "Title", seasons: [2], episodes: [5], codec: "hevc" },
  ],
  ["[Group] Title - 07v2 [720p]", { episodes: [7], resolution: "720p" }],
  // absolute numbers that look like resolutions: episode 1080 of a long-running show
  [
    "[Erai-raws] One Piece - 1080 [720p][Multiple Subtitle]",
    { title: "One Piece", episodes: [1080], resolution: "720p", group: "Erai-raws" },
  ],
  [
    "[Group] One Piece - 1071-1080 [1080p]",
    {
      title: "One Piece",
      episodes: [1071, 1072, 1073, 1074, 1075, 1076, 1077, 1078, 1079, 1080],
      resolution: "1080p",
      group: "Group",
    },
  ],
  [
    "[Group] Title - 01-12 [1080p] [Batch]",
    {
      title: "Title",
      episodes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      resolution: "1080p",
      group: "Group",
    },
  ],
  ["[Group] Title - 1080p", { title: "Title", episodes: [], resolution: "1080p" }],
  [
    "[Group] Title [1080p] [Batch]",
    { title: "Title", seasons: [], episodes: [], isComplete: true, isPack: true },
  ],
  ["[Group] Title Batch 1080p", { title: "Title", isComplete: true }],
  ["[Group] Title - 05 [1080p] [Batch]", { episodes: [5], isComplete: false }],
  [
    "[Group] Title 2nd Season - 05 [1080p]",
    { title: "Title", seasons: [2], episodes: [5], isPack: false },
  ],
  [
    "[Group] Title 2nd Season [1080p]",
    { title: "Title", seasons: [2], episodes: [], isPack: true },
  ],
  [
    "[Judas] Title (Season 1) [1080p][HEVC x265 10bit][Dual-Audio]",
    { title: "Title", seasons: [1], isPack: true, visual: ["10bit"], languages: ["multi"] },
  ],
  ["[Group] One Piece - 1100 [1080p]", { title: "One Piece", episodes: [1100] }],
  ["Title.2019.S01E01.1080p.WEB", { title: "Title", year: 2019 }],
];

const falsePositives: Case[] = [
  ["Movie.2020.1080p.BluRay.x264.DTS-HD.MA.5.1", { seasons: [], episodes: [] }],
  ["Movie.2020.720p.WEB-DL.H.265.AAC.2.0", { seasons: [], episodes: [], channels: "2.0" }],
  ["Movie.2020.1280x720.x264", { seasons: [], episodes: [], resolution: "720p" }],
  ["Movie - 2019 - 1080p", { title: "Movie", year: 2019, episodes: [] }],
  ["Movie.2020.2160p.WEB-DL.DDP5.1.HDR10.HEVC", { seasons: [], episodes: [], visual: ["hdr10"] }],
  ["Movie.2020.1080p.WEB-DL.DD+2.0.H.264-GRP", { seasons: [], episodes: [], channels: "2.0" }],
  [
    "Movie.2020.1080p.BluRay.AVC.REMUX.E-AC3.5.1",
    { source: "remux", episodes: [], audio: ["ddp"] },
  ],
  ["Movie 2019 1080p WEB-DL x264 5.1 ESub", { episodes: [], channels: "5.1" }],
  ["Show.S02E10.720p.HDTV.x264-KILLERS[eztv]", { seasons: [2], episodes: [10], group: "KILLERS" }],
  ["Show.S01E01.1080p.WEB.H264-GRP.mkv", { seasons: [1], episodes: [1], group: "GRP" }],
  ["Show.S01E01E02E03.720p", { episodes: [1, 2, 3] }],
  ["Show.S01E01-2019.720p", { seasons: [1], episodes: [1] }],
  [
    "Game.of.Thrones.S08E06.The.Iron.Throne.2160p.WEB.x265",
    { title: "Game of Thrones", episodes: [6], resolution: "2160p" },
  ],
  [
    "Shogun.2024.S01E01.Anjin.1080p.DSNP.WEB-DL.DDP5.1.H.264",
    { title: "Shogun", year: 2024, source: "webdl" },
  ],
  ["Show 2x5 HDTV", { seasons: [], episodes: [] }],
  ["Movie.2019.10bit.1080p.x265", { airDate: null, year: 2019 }],
];

const daily: Case[] = [
  [
    "The.Daily.Show.2024.01.15.Guest.Name.1080p.WEB.h264-EDITH",
    {
      title: "The Daily Show",
      airDate: "2024-01-15",
      year: null,
      seasons: [],
      episodes: [],
      isPack: false,
    },
  ],
  ["Jeopardy 2023-11-02 720p HDTV", { title: "Jeopardy", airDate: "2023-11-02" }],
  ["Late.Show.15.03.2022.720p.WEB", { title: "Late Show", airDate: "2022-03-15" }],
  ["Show.2024.02.30.720p.HDTV", { airDate: null }],
  [
    "The.Tonight.Show.Starring.Jimmy.Fallon.2024.01.15.Guest.720p.WEB",
    { airDate: "2024-01-15", resolution: "720p", channels: null },
  ],
];

/** decorations around the real release name: a CJK title before it, a library id tag after */
const decorated: Case[] = [
  [
    "【高清剧集网发布 www.BTHDTV.com】侠女内莉[杜比视界版本][全8集][简繁英字幕].Neagley.S01.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.DV.H.265-BlackTV",
    {
      title: "Neagley",
      seasons: [1],
      isPack: true,
      resolution: "2160p",
      source: "webdl",
      codec: "hevc",
      visual: ["dv"],
      group: "BlackTV",
    },
  ],
  ["侠女内莉.Neagley.S01E08.2160p.WEB-DL", { title: "Neagley", seasons: [1], episodes: [8] }],
  // a CJK title alone stays the title
  ["侠女内莉.S01E08.2160p.WEB-DL", { title: "侠女内莉", seasons: [1], episodes: [8] }],
  ["侠女内莉[全8集].S01.2160p.WEB-DL", { title: "侠女内莉", seasons: [1], isPack: true }],
  [
    "Neagley.S01.2160p.AMZN.WEB.DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV {imdb-tt33539520}",
    { title: "Neagley", seasons: [1], group: "BlackTV", visual: ["hdr10plus"] },
  ],
  [
    "Neagley 2026 S01 2160p AMZN WEB.DL DDP5 1 Atmos DV HDR10Plus H 265-KRATOS {imdb-tt33539520}",
    { title: "Neagley", year: 2026, group: "KRATOS" },
  ],
  ["Movie (2020) {tmdb-12345} 1080p WEB-DL x264-GRP", { title: "Movie", year: 2020, group: "GRP" }],
];

/** the episodes a pack holds, stated in a CJK note or a Latin range (Reacher season 4: 8 episodes) */
const SITE = "【高清剧集网发布 www.DDHDTV.com】侠探杰克.第四季";
const TAIL = "[简繁英字幕].Reacher.S04.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.H.265-ADWeb";
const episodeRanges: Case[] = [
  [
    `${SITE}[第01-03集]${TAIL}`,
    { title: "Reacher", seasons: [4], episodes: [1, 2, 3], isPack: false, resolution: "2160p" },
  ],
  [`${SITE}[第06-08集]${TAIL}`, { title: "Reacher", seasons: [4], episodes: [6, 7, 8] }],
  [`${SITE}[第01集-第03集]${TAIL}`, { seasons: [4], episodes: [1, 2, 3] }],
  // all 8 episodes: the whole season
  [`${SITE}[全8集]${TAIL}`, { title: "Reacher", seasons: [4], episodes: [], isPack: true }],
  [`${SITE}[更新至第05集]${TAIL}`, { seasons: [4], episodes: [1, 2, 3, 4, 5] }],
  // CJK only: the season and episodes come from the CJK markers
  ["侠探杰克 第四季 第01-03集 2160p", { title: "侠探杰克", seasons: [4], episodes: [1, 2, 3] }],
  ["侠探杰克.第四季.第08集.2160p.mkv", { title: "侠探杰克", seasons: [4], episodes: [8] }],
  ["侠探杰克.第四季.全8集.2160p", { title: "侠探杰克", seasons: [4], isPack: true }],
  ["侠探杰克.全8集.2160p", { title: "侠探杰克", seasons: [], isPack: true, isComplete: true }],
  ["Show.S02.第十二集.1080p", { title: "Show", seasons: [2], episodes: [12] }],
  ["리처 시즌4 1-3화 1080p", { title: "리처", seasons: [4], episodes: [1, 2, 3] }],
  // a CJK note of another season leaves the Latin season pack alone
  ["Reacher.第三季[第01-03集].S04.2160p.WEB-DL", { seasons: [4], episodes: [], isPack: true }],
  // Latin ranges
  ["Reacher.S04E01-E03.2160p.WEB-DL", { seasons: [4], episodes: [1, 2, 3], isPack: false }],
  ["Reacher.S04E01-03.2160p.WEB-DL", { seasons: [4], episodes: [1, 2, 3] }],
  ["Reacher.S04EP01-EP03.2160p.WEB-DL", { title: "Reacher", seasons: [4], episodes: [1, 2, 3] }],
  ["Reacher.S04.EP01-03.2160p.WEB-DL", { seasons: [4], episodes: [1, 2, 3] }],
  ["Reacher S04 Episodes 1-3 2160p", { title: "Reacher", seasons: [4], episodes: [1, 2, 3] }],
  ["Reacher S04 Ep 1~3 2160p", { seasons: [4], episodes: [1, 2, 3] }],
  ["Reacher.E01-E03.2160p.WEB-DL", { seasons: [], episodes: [1, 2, 3] }],
  ["Reacher Episodes 1-3 2160p", { seasons: [], episodes: [1, 2, 3] }],
  ["Reacher.S04.COMPLETE.2160p.WEB-DL", { seasons: [4], episodes: [], isPack: true }],
];

describe("parseRelease corpus", () => {
  const all = [
    ...movies,
    ...episodes,
    ...packs,
    ...anime,
    ...falsePositives,
    ...daily,
    ...decorated,
    ...episodeRanges,
  ];
  it("has a large enough corpus", () => {
    expect(all.length).toBeGreaterThanOrEqual(80);
  });
  for (const [name, expected] of all) {
    it(name, () => {
      expect(parseRelease(name)).toMatchObject(expected);
    });
  }
});
