/**
 * Neagley (tt33539520): torrents from a shared torrent database answer for the show (trimmed:
 * the S01E08 releases a person reported missing, the releases served instead, one torrent of
 * another episode). Torrent names, sizes and file lists are as the database returned them.
 *
 * - NTB_PACK: season pack, its E08 file tagged with the episode id (file index unknown)
 * - BLACKTV_DV / BLACKTV_HDR: season packs named after a Chinese site and title
 * - BLACKTV_HDR_TAGGED: the HDR one again under another hash, no file tagged with an episode,
 *   with a media-library id tag in the name
 */
import type { TorrentDbItem } from "../sources/torrent-db.ts";

export const NTB_PACK: TorrentDbItem = {
  hash: "e0366568c64bdb1b38bcad7a361089e9d95abf2e",
  name: "Neagley.S01.2160p.AMZN.WEB-DL.DDP5.1.DV.H.265-NTb",
  size: 56905965235,
  seeders: 0,
  files: [
    {
      n: "Neagley.S01E01.L.Train.2160p.AMZN.WEB-DL.DDP5.1.DV.H.265-NTb.mkv",
      i: -1,
      s: 8323901036,
      sid: "tt33539520:1:1",
    },
    {
      n: "Neagley.S01E02.Team.Building.Exercises.2160p.AMZN.WEB-DL.DDP5.1.DV.H.265-NTb.mkv",
      i: -1,
      s: 6774072838,
      sid: "*",
    },
    {
      n: "Neagley.S01E03.Hammer.Time.2160p.AMZN.WEB-DL.DDP5.1.DV.H.265-NTb.mkv",
      i: -1,
      s: 7702051752,
      sid: "*",
    },
    {
      n: "Neagley.S01E04.Breaking.and.Entering.2160p.AMZN.WEB-DL.DDP5.1.DV.H.265-NTb.mkv",
      i: -1,
      s: 7518646855,
      sid: "tt33539520:1:4",
    },
    {
      n: "Neagley.S01E05.Trip.2160p.AMZN.WEB-DL.DDP5.1.DV.H.265-NTb.mkv",
      i: -1,
      s: 5869492551,
      sid: "tt33539520:1:5",
    },
    {
      n: "Neagley.S01E06.Rocked.2160p.AMZN.WEB-DL.DDP5.1.DV.H.265-NTb.mkv",
      i: -1,
      s: 6558765924,
      sid: "*",
    },
    {
      n: "Neagley.S01E07.Lebrons.No.Jordan.2160p.AMZN.WEB-DL.DDP5.1.DV.H.265-NTb.mkv",
      i: -1,
      s: 6530087764,
      sid: "tt33539520:1:7",
    },
    {
      n: "Neagley.S01E08.Touched.2160p.AMZN.WEB-DL.DDP5.1.DV.H.265-NTb.mkv",
      i: -1,
      s: 7628946515,
      sid: "tt33539520:1:8",
    },
  ],
};

export const BLACKTV_DV: TorrentDbItem = {
  hash: "3dbb8cd071a1f0e05cea39c25da04ca842935e6f",
  name: "【高清剧集网发布 www.BTHDTV.com】侠女内莉[杜比视界版本][全8集][简繁英字幕].Neagley.S01.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.DV.H.265-BlackTV",
  size: 56909866548,
  seeders: 1,
  files: [
    {
      n: "Neagley.S01E01.L.Train.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.DV.H.265-BlackTV.mkv",
      i: 0,
      s: 8323831144,
      sid: "tt33539520:1:1",
    },
    {
      n: "Neagley.S01E02.Team.Building.Exercises.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.DV.H.265-BlackTV.mkv",
      i: 1,
      s: 6774021625,
      sid: "tt33539520:1:2",
    },
    {
      n: "Neagley.S01E03.Hammer.Time.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.DV.H.265-BlackTV.mkv",
      i: 2,
      s: 7701985207,
      sid: "tt33539520:1:3",
    },
    {
      n: "Neagley.S01E04.Breaking.&.Entering.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.DV.H.265-BlackTV.mkv",
      i: 3,
      s: 7518595166,
      sid: "tt33539520:1:4",
    },
    {
      n: "Neagley.S01E04.Breaking.and.Entering.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.DV.H.265-BlackTV.mkv",
      i: -1,
      s: 7518595166,
      sid: "tt33539520:1:4",
    },
    {
      n: "Neagley.S01E05.Trip.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.DV.H.265-BlackTV.mkv",
      i: 4,
      s: 5869449636,
      sid: "tt33539520:1:5",
    },
    {
      n: "Neagley.S01E06.Rocked.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.DV.H.265-BlackTV.mkv",
      i: 5,
      s: 6558712242,
      sid: "tt33539520:1:6",
    },
    {
      n: "Neagley.S01E07.Lebrons.No.Jordan.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.DV.H.265-BlackTV.mkv",
      i: 6,
      s: 6530039150,
      sid: "tt33539520:1:7",
    },
    {
      n: "Neagley.S01E08.Touched.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.DV.H.265-BlackTV.mkv",
      i: 7,
      s: 7628897720,
      sid: "tt33539520:1:8",
    },
    {
      n: "更多电视剧集下载请访问 高清剧集网官网（www.BPHDTV.com）.png",
      i: 8,
      s: 1947182,
      sid: "*",
    },
    {
      n: "更多电视剧集下载请访问 高清剧集网官网（www.BTHDTV.com）.png",
      i: 9,
      s: 1193738,
      sid: "*",
    },
    {
      n: "更多电视剧集下载请访问 高清剧集网官网（www.DDHDTV.com）.png",
      i: 10,
      s: 1193738,
      sid: "*",
    },
  ],
};

export const BLACKTV_HDR: TorrentDbItem = {
  hash: "ffa24bf3163c8e3fdc8c4ca22c5650ea2829b28f",
  name: "【高清剧集网发布 www.BTHDTV.com】侠女内莉[全8集][简繁英字幕].Neagley.S01.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV",
  size: 56335319770,
  seeders: 5,
  files: [
    {
      n: "Neagley.S01E01.L.Train.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 0,
      s: 8231418910,
      sid: "tt33539520:1:1",
    },
    {
      n: "Neagley.S01E02.Team.Building.Exercises.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 1,
      s: 6713609767,
      sid: "tt33539520:1:2",
    },
    {
      n: "Neagley.S01E03.Hammer.Time.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 2,
      s: 7633229545,
      sid: "tt33539520:1:3",
    },
    {
      n: "Neagley.S01E04.Breaking.&.Entering.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 3,
      s: 7448024310,
      sid: "*",
    },
    {
      n: "Neagley.S01E04.Breaking.and.Entering.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: -1,
      s: 7448024310,
      sid: "tt33539520:1:4",
    },
    {
      n: "Neagley.S01E05.Trip.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 4,
      s: 5794482651,
      sid: "tt33539520:1:5",
    },
    {
      n: "Neagley.S01E06.Rocked.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 5,
      s: 6497623247,
      sid: "tt33539520:1:6",
    },
    {
      n: "Neagley.S01E07.Lebrons.No.Jordan.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 6,
      s: 6463548222,
      sid: "tt33539520:1:7",
    },
    {
      n: "Neagley.S01E08.Touched.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 7,
      s: 7549048460,
      sid: "tt33539520:1:8",
    },
    {
      n: "更多电视剧集下载请访问 高清剧集网官网（www.BPHDTV.com）.png",
      i: 8,
      s: 1947182,
      sid: "*",
    },
    {
      n: "更多电视剧集下载请访问 高清剧集网官网（www.BTHDTV.com）.png",
      i: 9,
      s: 1193738,
      sid: "*",
    },
    {
      n: "更多电视剧集下载请访问 高清剧集网官网（www.DDHDTV.com）.png",
      i: 10,
      s: 1193738,
      sid: "*",
    },
  ],
};

export const BLACKTV_HDR_TAGGED: TorrentDbItem = {
  hash: "54ad48ee405f7f3468bd29f68332fea3ae33527d",
  name: "Neagley.S01.2160p.AMZN.WEB.DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV {imdb-tt33539520}",
  size: 56335319770,
  seeders: 0,
  files: [
    {
      n: "Neagley.S01E01.L.Train.2160p.AMZN.WEB.DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 0,
      s: 8231418910,
      sid: "*",
    },
    {
      n: "Neagley.S01E02.Team.Building.Exercises.2160p.AMZN.WEB.DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 1,
      s: 6713609767,
      sid: "*",
    },
    {
      n: "Neagley.S01E03.Hammer.Time.2160p.AMZN.WEB.DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 2,
      s: 7633229545,
      sid: "*",
    },
    {
      n: "Neagley.S01E04.Breaking.&.Entering.2160p.AMZN.WEB.DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 3,
      s: 7448024310,
      sid: "*",
    },
    {
      n: "Neagley.S01E05.Trip.2160p.AMZN.WEB.DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 4,
      s: 5794482651,
      sid: "*",
    },
    {
      n: "Neagley.S01E06.Rocked.2160p.AMZN.WEB.DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 5,
      s: 6497623247,
      sid: "*",
    },
    {
      n: "Neagley.S01E07.Lebrons.No.Jordan.2160p.AMZN.WEB.DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 6,
      s: 6463548222,
      sid: "*",
    },
    {
      n: "Neagley.S01E08.Touched.2160p.AMZN.WEB.DL.DDP.5.1.Atmos.HDR10+.H.265-BlackTV.mkv",
      i: 7,
      s: 7549048460,
      sid: "*",
    },
    {
      n: "更多电视剧集下载请访问 高清剧集网官网（www.BPHDTV.com）.png",
      i: 8,
      s: 1947182,
      sid: "*",
    },
    {
      n: "更多电视剧集下载请访问 高清剧集网官网（www.BTHDTV.com）.png",
      i: 9,
      s: 1193738,
      sid: "*",
    },
    {
      n: "更多电视剧集下载请访问 高清剧集网官网（www.DDHDTV.com）.png",
      i: 10,
      s: 1193738,
      sid: "*",
    },
  ],
};

export const NTB_E08_DV: TorrentDbItem = {
  hash: "cb82876f96bade6aab2f51a2dfd96d5641be50a9",
  name: "www.UIndex.org    -    Neagley S01E08 Touched 2160p AMZN WEB-DL DDP5 1 DV H 265-NTb",
  size: 7628948016,
  seeders: 5,
  files: [
    {
      n: "Neagley S01E08 Touched 2160p AMZN WEB-DL DDP5 1 DV H 265-NTb.mkv",
      i: 0,
      s: 7628946515,
      sid: "tt33539520:1:8",
    },
    {
      n: "Neagley S01E08 Touched 2160p AMZN WEB-DL DDP5 1 DV H 265-NTb.mkv.nfo",
      i: 1,
      s: 1374,
      sid: "*",
    },
    { n: "Torrent Downloaded From     UIndex.org      .txt", i: 2, s: 127, sid: "*" },
  ],
};

export const NTB_E08: TorrentDbItem = {
  hash: "146132ef9e62ba73604630b86d9d83eec22a5c38",
  name: "www.UIndex.org    -    Neagley S01E08 Touched 2160p AMZN WEB-DL DDP5 1 H 265-NTb",
  size: 5782288317,
  seeders: 4,
  files: [
    {
      n: "Neagley S01E08 Touched 2160p AMZN WEB-DL DDP5 1 H 265-NTb.mkv",
      i: 0,
      s: 5782286830,
      sid: "tt33539520:1:8",
    },
    {
      n: "Neagley S01E08 Touched 2160p AMZN WEB-DL DDP5 1 H 265-NTb.mkv.nfo",
      i: 1,
      s: 1360,
      sid: "*",
    },
    { n: "Torrent Downloaded From     UIndex.org      .txt", i: 2, s: 127, sid: "*" },
  ],
};

export const FRQC_PACK: TorrentDbItem = {
  hash: "d7c34962e9cfde096b673aa2f701965af7b5a768",
  name: "Neagley.S01.MULTi.VF2.2160p.HDR.DV.WEB.EAC3.5.1.H265-FRQC",
  size: 62349563990,
  seeders: 0,
  files: [
    {
      n: "Neagley.S01E01.MULTi.VF2.2160p.HDR.DV.WEB.EAC3.5.1.H265-FRQC.mkv",
      i: 0,
      s: 9102846583,
      sid: "tt33539520:1:1",
    },
    {
      n: "Neagley.S01E02.MULTi.VF2.2160p.HDR.DV.WEB.EAC3.5.1.H265-FRQC.mkv",
      i: 1,
      s: 7433408836,
      sid: "tt33539520:1:2",
    },
    {
      n: "Neagley.S01E03.MULTi.VF2.2160p.HDR.DV.WEB.EAC3.5.1.H265-FRQC.mkv",
      i: 2,
      s: 8443136373,
      sid: "tt33539520:1:3",
    },
    {
      n: "Neagley.S01E04.MULTi.VF2.2160p.HDR.DV.WEB.EAC3.5.1.H265-FRQC.mkv",
      i: 3,
      s: 8240860508,
      sid: "tt33539520:1:4",
    },
    {
      n: "Neagley.S01E05.MULTi.VF2.2160p.HDR.DV.WEB.EAC3.5.1.H265-FRQC.mkv",
      i: 4,
      s: 6423105480,
      sid: "tt33539520:1:5",
    },
    {
      n: "Neagley.S01E06.MULTi.VF2.2160p.HDR.DV.WEB.EAC3.5.1.H265-FRQC.mkv",
      i: 5,
      s: 7195299565,
      sid: "tt33539520:1:6",
    },
    {
      n: "Neagley.S01E07.MULTi.VF2.2160p.HDR.DV.WEB.EAC3.5.1.H265-FRQC.mkv",
      i: 6,
      s: 7158914757,
      sid: "tt33539520:1:7",
    },
    {
      n: "Neagley.S01E08.MULTi.VF2.2160p.HDR.DV.WEB.EAC3.5.1.H265-FRQC.mkv",
      i: 7,
      s: 8351991888,
      sid: "tt33539520:1:8",
    },
  ],
};

export const KRATOS_PACK: TorrentDbItem = {
  hash: "22d32f136898cc8b85eb26b3a863726212cfbb86",
  name: "Neagley 2026 S01 2160p AMZN WEB.DL DDP5 1 Atmos DV HDR10Plus H 265-KRATOS {imdb-tt33539520}",
  size: 43024201438,
  seeders: 22,
  files: [
    {
      n: "Neagley.2026.S01E01.L.Train.2160p.AMZN.WEB.DL.DDP5.1.Atmos.DV.HDR10Plus.H.265-KRATOS.mkv",
      i: 0,
      s: 6284047314,
      sid: "tt33539520:1:1",
    },
    {
      n: "Neagley.2026.S01E02.Team.Building.Exercises.2160p.AMZN.WEB.DL.DDP5.1.Atmos.DV.HDR10Plus.H.265-KRATOS.mkv",
      i: 1,
      s: 5123587203,
      sid: "tt33539520:1:2",
    },
    {
      n: "Neagley.2026.S01E03.Hammer.Time.2160p.AMZN.WEB.DL.DDP5.1.Atmos.DV.HDR10Plus.H.265-KRATOS.mkv",
      i: 2,
      s: 5829366328,
      sid: "tt33539520:1:3",
    },
    {
      n: "Neagley.2026.S01E04.Breaking.and.Entering.2160p.AMZN.WEB.DL.DDP5.1.Atmos.DV.HDR10Plus.H.265-KRATOS.mkv",
      i: 3,
      s: 5689794439,
      sid: "tt33539520:1:4",
    },
    {
      n: "Neagley.2026.S01E05.Trip.2160p.AMZN.WEB.DL.DDP5.1.Atmos.DV.HDR10Plus.H.265-KRATOS.mkv",
      i: 4,
      s: 4429117981,
      sid: "tt33539520:1:5",
    },
    {
      n: "Neagley.2026.S01E06.Rocked.2160p.AMZN.WEB.DL.DDP5.1.Atmos.DV.HDR10Plus.H.265-KRATOS.mkv",
      i: 5,
      s: 4960009089,
      sid: "tt33539520:1:6",
    },
    {
      n: "Neagley.2026.S01E07.Lebrons.No.Jordan.2160p.AMZN.WEB.DL.DDP5.1.Atmos.DV.HDR10Plus.H.265-KRATOS.mkv",
      i: 6,
      s: 4937118794,
      sid: "tt33539520:1:7",
    },
    {
      n: "Neagley.2026.S01E08.Touched.2160p.AMZN.WEB.DL.DDP5.1.Atmos.DV.HDR10Plus.H.265-KRATOS.mkv",
      i: 7,
      s: 5771160290,
      sid: "tt33539520:1:8",
    },
  ],
};

export const CAKES_E08: TorrentDbItem = {
  hash: "73a37185aeb988509ea47cd19f2901dfa75fb84c",
  name: "Neagley.S01E08.HDR.2160p.WEB.H265-CAKES",
  size: 7716782449,
  seeders: 0,
  files: [
    { n: "neagley.s01e08.hdr.2160p.web.h265-cakes-sample.mkv", i: 0, s: 167712383, sid: "*" },
    { n: "neagley.s01e08.hdr.2160p.web.h265-cakes.mkv", i: 1, s: 7549061460, sid: "*" },
  ],
};

export const NTB_E01: TorrentDbItem = {
  hash: "128adac01ee088e8675fc828db36df1ff2caf1b2",
  name: "www.UIndex.org    -    Neagley S01E01 L Train 2160p AMZN WEB-DL DDP5 1 DV H 265-NTb",
  size: 8323902534,
  seeders: 6,
  files: [
    {
      n: "Neagley S01E01 L Train 2160p AMZN WEB-DL DDP5 1 DV H 265-NTb.mkv",
      i: 0,
      s: 8323901036,
      sid: "tt33539520:1:1",
    },
    {
      n: "Neagley S01E01 L Train 2160p AMZN WEB-DL DDP5 1 DV H 265-NTb.mkv.nfo",
      i: 1,
      s: 1371,
      sid: "*",
    },
    { n: "Torrent Downloaded From     UIndex.org      .txt", i: 2, s: 127, sid: "*" },
  ],
};

export const NEAGLEY_ITEMS: TorrentDbItem[] = [
  NTB_PACK,
  BLACKTV_DV,
  BLACKTV_HDR,
  BLACKTV_HDR_TAGGED,
  NTB_E08_DV,
  NTB_E08,
  FRQC_PACK,
  KRATOS_PACK,
  CAKES_E08,
  NTB_E01,
];
