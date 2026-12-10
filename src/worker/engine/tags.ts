/**
 * Quality tag detection for release names: resolution, source, codec, visual, audio, channels.
 *
 * All detectors run on the *tag region* of a name (everything after the title), already
 * normalised so `.` and `_` read as spaces (positions are preserved).
 */
import type { AudioTag, Codec, Resolution, Source, VisualTag } from "@shared/filters.ts";
import { AUDIO_TAGS, VISUAL_TAGS } from "@shared/filters.ts";
import { bounded, boundedAudio } from "./text.ts";

// ---------- resolution ----------

const PIXELS_P = /(?<![A-Za-z0-9])(\d{3,4})[pi](?![A-Za-z0-9])/i;
const PIXELS_WXH = /(?<![A-Za-z0-9])(\d{3,4}) ?[x×] ?(\d{3,4})(?![A-Za-z0-9])/i;
const RES_UHD = bounded("4k|uhd|8k|2160|4320");
const RES_FHD = bounded("fhd|full ?hd");

function fromHeight(h: number): Resolution {
  if (h >= 2000) return "2160p";
  if (h >= 1300) return "1440p";
  if (h >= 1000) return "1080p";
  if (h >= 700) return "720p";
  if (h >= 560) return "576p";
  if (h >= 200) return "480p";
  return "unknown";
}

function fromWidth(w: number): Resolution | null {
  if (w >= 3800) return "2160p";
  if (w >= 2500) return "1440p";
  if (w >= 1900) return "1080p";
  if (w >= 1200) return "720p";
  return null;
}

/** Explicit pixel counts win over marketing words: `1080p UHD BluRay` is a 1080p encode. */
export function detectResolution(region: string): Resolution {
  const p = PIXELS_P.exec(region);
  if (p) {
    const r = fromHeight(Number(p[1]));
    if (r !== "unknown") return r;
  }
  const wxh = PIXELS_WXH.exec(region);
  if (wxh) {
    // cropped scope encodes (1920x800) are still "1080p": trust the width first
    const r = fromWidth(Number(wxh[1])) ?? fromHeight(Number(wxh[2]));
    if (r !== "unknown") return r;
  }
  if (RES_UHD.test(region)) return "2160p";
  if (RES_FHD.test(region)) return "1080p";
  return "unknown";
}

// ---------- source ----------

/** Checked in order: the first rule that hits decides. REMUX before BluRay; pre-release before retail. */
const SOURCE_RULES: [RegExp, Source][] = [
  [bounded("(?:bd|uhd|blu-?ray)? ?remux|bdremux"), "remux"],
  [bounded("hd-?cam(?:rip)?|cam-?rip|hq-?cam|workprint"), "cam"],
  [bounded("CAM", ""), "cam"],
  [bounded("tele-?sync|hd-?ts|telecine|hd-?tc|pre-?dvd|pdvd"), "telesync"],
  [bounded("TS|TC", ""), "telesync"],
  // R5: early region-5 DVD release, same pre-retail quality class as a screener
  [bounded("(?:dvd|bd|web|hd)-? ?scr(?:eener)?|screener|scr|(?:dvd-?)?r5"), "screener"],
  [
    bounded("blu-?ray|bd-?rip|br-?rip|bdmv|bd(?:25|50|66|100)|bd|uhd ?bd|hd-?dvd|bd-?iso"),
    "bluray",
  ],
  [bounded("web-?rip|hd-?rip|web-?cap"), "webrip"],
  [bounded("web-?dl|web|amzn|dsnp|hmax|atvp|pcok|pmtp|hulu|itunes"), "webdl"],
  [bounded("NF", ""), "webdl"],
  [bounded("a?hdtv(?:rip)?|pdtv|sdtv|uhdtv|dsr(?:ip)?|tv-?rip|sat-?rip|dvb"), "hdtv"],
  [bounded("dvd-?rip|dvd(?:r|5|9)?|dvd-?full|vhs-?rip"), "dvd"],
];

export function detectSource(region: string): Source {
  for (const [re, source] of SOURCE_RULES) if (re.test(region)) return source;
  return "unknown";
}

// ---------- codec ----------

const CODEC_RULES: [RegExp, Codec][] = [
  [bounded("av1"), "av1"],
  [bounded("[xh] ?-?265|hevc"), "hevc"],
  [bounded("[xh] ?-?264|avc"), "avc"],
  [bounded("vc-? ?1"), "vc1"],
  [bounded("mpeg-? ?2"), "mpeg2"],
  [bounded("xvid|divx"), "xvid"],
];

export function detectCodec(region: string): Codec {
  for (const [re, codec] of CODEC_RULES) if (re.test(region)) return codec;
  return "unknown";
}

// ---------- visual ----------

const VISUAL_RULES: Record<VisualTag, RegExp> = {
  dv: bounded("dv|dovi|do vi|dolby ?vision|dv ?hdr(?:10)?(?:\\+|plus)?|dvhdr"),
  hdr10plus: bounded("(?:dv ?)?hdr ?10 ?(?:\\+|plus|p)"),
  hdr10: bounded("(?:dv ?)?hdr ?10(?! ?(?:\\+|plus|p))"),
  hdr: bounded("(?:dv ?)?hdr"),
  hlg: bounded("hlg"),
  "10bit": bounded("10 ?-?bits?|hi10p?|10bpc|yuv420p10"),
  "3d": bounded("3d|h-?sbs|sbs|h-?ou|half-?(?:sbs|ou)|hou|htab|ftab"),
};

export function detectVisual(region: string): VisualTag[] {
  return VISUAL_TAGS.filter((tag) => VISUAL_RULES[tag].test(region));
}

// ---------- audio ----------

const AUDIO_RULES: Record<AudioTag, RegExp> = {
  atmos: boundedAudio("atmos|ddpa|dd\\+a"),
  truehd: boundedAudio("true-? ?hd"),
  // plain `bounded`: "DTS x264" must not read as DTS:X
  dtsx: bounded("dts ?[-:]? ?x"),
  dtshdma: boundedAudio("dts-? ?hd(?! ?-?hra)(?: ?-?ma)?|dts-? ?ma"),
  dts: boundedAudio("dts(?: ?-?(?:es|hd ?-?hra|hra))?"),
  ddp: boundedAudio("ddp|dd\\+|e-?ac-?3|dolby digital plus"),
  // "(?<!e-)": the AC3 inside "E-AC3" is Dolby Digital Plus, not plain DD
  dd: boundedAudio("dd(?!\\+)|(?<!e-)ac-?3|dolby digital(?! plus)"),
  aac: boundedAudio("(?:he-?)?aac(?:-? ?lc)?"),
  flac: boundedAudio("flac"),
  opus: boundedAudio("opus"),
  mp3: boundedAudio("mp3"),
};

export function detectAudio(region: string): AudioTag[] {
  const found = new Set(AUDIO_TAGS.filter((tag) => AUDIO_RULES[tag].test(region)));
  // "DTS-HD MA" / "DTS:X" also satisfy the plain DTS rule: keep only the most specific tag
  if (found.has("dtsx") || found.has("dtshdma")) found.delete("dts");
  return AUDIO_TAGS.filter((t) => found.has(t));
}

// ---------- channels ----------

/**
 * "5.1" / "7.1" / "2.0" glued to an audio codec or standing alone between separators.
 * Runs on the *raw* region (dots intact) so `x264.10bit` or `eps1.0` don't read as channels.
 */
const CHANNELS_RE =
  /(?:^|[\s._\-[(+]|ddp|dd|aac|ac3|eac3|ma|dts|hd|atmos|flac|opus|pcm|mp3)([1-9])[._ ]([01])(?!\d)/i;
const CHANNELS_CH_RE = /(?<![A-Za-z0-9])([268])ch(?![A-Za-z0-9])/i;
const CH_MAP: Record<string, string> = { "2": "2.0", "6": "5.1", "8": "7.1" };

export function detectChannels(rawRegion: string): string | null {
  const m = CHANNELS_RE.exec(rawRegion);
  if (m) return `${m[1]}.${m[2]}`;
  const ch = CHANNELS_CH_RE.exec(rawRegion);
  return ch ? (CH_MAP[ch[1] ?? ""] ?? null) : null;
}

// ---------- extras ----------

const EXTRA_TAIL = bounded(
  "sample|trailers?|teasers?|featurettes?|extras|bonus(?: features?)?|behind the scenes|deleted scenes|making of|bloopers|gag reel|interviews?",
);
const EXTRA_TITLE = /^(?:sample|trailer|teaser|featurette|extras?|bonus)$/i;

/**
 * Samples/trailers/featurettes. The title only counts when the whole name is just that word
 * and carries no episode info ("sample.mkv" yes; "Extras S01E01" is Ricky Gervais' show).
 */
export function detectExtra(tagRegion: string, title: string, hasSeriesInfo: boolean): boolean {
  return EXTRA_TAIL.test(tagRegion) || (!hasSeriesInfo && EXTRA_TITLE.test(title.trim()));
}

// ---------- Dolby Vision layering ----------

/**
 * A DV release counts as having an HDR fallback layer when it also carries HDR10/HDR10+, or a
 * generic "HDR" tag (groups label hybrids "DV HDR"); set false to require HDR10/HDR10+.
 */
export const GENERIC_HDR_IS_DV_FALLBACK = true;

/**
 * "dv-only": Dolby Vision with no HDR base layer (e.g. profile 5 web releases), which shows
 * wrong colours on non-DV displays. "dv-hdr": DV plus an HDR layer, plays as HDR anywhere.
 */
export type DvLayer = "none" | "dv-only" | "dv-hdr";

export function dvLayer(visual: readonly VisualTag[]): DvLayer {
  if (!visual.includes("dv")) return "none";
  const fallback =
    visual.includes("hdr10") ||
    visual.includes("hdr10plus") ||
    (GENERIC_HDR_IS_DV_FALLBACK && visual.includes("hdr"));
  return fallback ? "dv-hdr" : "dv-only";
}
