/**
 * The facts a stream's text is made of (the template fields of src/shared/stream-format.ts),
 * as display text: "" for anything unknown. Pure; computed once per served stream.
 */
import { DEBRID_PROVIDERS, debridInfo, type DebridProviderId } from "@shared/debrid-providers.ts";
import type { AudioTag, Codec, Source, VisualTag } from "@shared/filters.ts";
import { VISUAL_TAGS } from "@shared/filters.ts";
import type { StreamField } from "@shared/stream-format.ts";
import { stripControl } from "@shared/stream-template.ts";
import type { Candidate, FormatContext, MediaMeta } from "../core/types.ts";
import { bitrateMbps, BYTES_PER_GB } from "./rank.ts";
import { releaseLanguages } from "./release-languages.ts";
import { basename } from "./text.ts";

/** What the debrid service can do with a release right now, as the stream name shows it. */
export type CacheState = "cached" | "uncached" | "unknown";

/**
 * ⚡ = plays at once (cached, or already in the person's own debrid account); ⬇️ = not cached,
 * playing it starts a download; ❓ = the service can't tell before playing (Real-Debrid).
 */
export const CACHE_GLYPH: Record<CacheState, string> = {
  cached: "⚡",
  uncached: "⬇️",
  unknown: "❓",
};

/** the cache state in words, for styles without emoji */
export const CACHE_TEXT: Record<CacheState, string> = {
  cached: "Cached",
  uncached: "Not cached",
  unknown: "Cache unknown",
};

/** short service names in the stream name's tag: "[TB⚡]", "[RD❓]" (descriptor `short`) */
export const SERVICE_SHORT = Object.fromEntries(
  DEBRID_PROVIDERS.map((id) => [id, debridInfo(id).short]),
) as Record<DebridProviderId, string>;

/** the library field's text (the Default style shows it as LIBRARY_NOTE) */
export const LIBRARY_TEXT = "In your library";
/** description line of a torrent already in the person's debrid account */
export const LIBRARY_NOTE = `📚 ${LIBRARY_TEXT}`;

const SOURCE_LABEL: Record<Source, string> = {
  remux: "BluRay REMUX",
  bluray: "BluRay",
  webdl: "WEB-DL",
  webrip: "WEBRip",
  hdtv: "HDTV",
  dvd: "DVD",
  screener: "SCR",
  telesync: "TS",
  cam: "CAM",
  unknown: "",
};

const CODEC_LABEL: Record<Codec, string> = {
  av1: "AV1",
  hevc: "HEVC",
  avc: "AVC",
  vc1: "VC-1",
  mpeg2: "MPEG-2",
  xvid: "XviD",
  unknown: "",
};

const VISUAL_LABEL: Record<VisualTag, string> = {
  dv: "DV",
  hdr10plus: "HDR10+",
  hdr10: "HDR10",
  hdr: "HDR",
  hlg: "HLG",
  "10bit": "10bit",
  "3d": "3D",
};

const AUDIO_LABEL: Record<AudioTag, string> = {
  atmos: "Atmos",
  truehd: "TrueHD",
  dtsx: "DTS:X",
  dtshdma: "DTS-HD MA",
  dts: "DTS",
  ddp: "DD+",
  dd: "DD",
  aac: "AAC",
  flac: "FLAC",
  opus: "Opus",
  mp3: "MP3",
};

export function formatBytes(bytes: number): string {
  const gb = bytes / BYTES_PER_GB;
  if (gb >= 1) return `${gb.toFixed(gb >= 10 ? 1 : 2)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

function span(nums: number[]): string {
  const first = nums[0];
  const last = nums[nums.length - 1];
  if (first === undefined || last === undefined) return "";
  const contiguous = nums.every((n, i) => n === first + i);
  if (nums.length === 1) return String(first);
  return contiguous ? `${first}–${last}` : nums.join(", ");
}

/** "Season 1 pack", "Seasons 1–3 pack (complete)", "Complete series", "Episodes 2–4" */
export function packText(c: Candidate): string {
  const p = c.parsed;
  if (p.isComplete && p.seasons.length === 0) return "Complete series";
  if (p.isPack && p.seasons.length > 1) {
    return `Seasons ${span(p.seasons)} pack${p.isComplete ? " (complete)" : ""}`;
  }
  if (p.isPack && p.seasons.length === 1) return `Season ${span(p.seasons)} pack`;
  if (p.episodes.length > 1) return `Episodes ${span(p.episodes)}`;
  return "";
}

/** a library release counts as cached: it is already in the person's account */
export function cacheState(c: Pick<Candidate, "cached" | "inLibrary">): CacheState {
  if (c.inLibrary || c.cached === true) return "cached";
  return c.cached === false ? "uncached" : "unknown";
}

/** "[TB⚡]", "[RD❓]"; without a known service just the glyph ("[⚡]") */
export function serviceTag(debrid: DebridProviderId | undefined, state: CacheState): string {
  return `[${debrid ? SERVICE_SHORT[debrid] : ""}${CACHE_GLYPH[state]}]`;
}

/** Strongest HDR marker for the short name: DV, else HDR10+, else HDR (HDR10/HDR/HLG). */
export function hdrMarker(visual: readonly VisualTag[]): string {
  if (visual.includes("dv")) return "DV";
  if (visual.includes("hdr10plus")) return "HDR10+";
  if (visual.some((t) => t === "hdr10" || t === "hdr" || t === "hlg")) return "HDR";
  return "";
}

/**
 * Visual tags in display order, joined with " · " so a DV-only release ("DV") reads clearly
 * differently from a DV release with an HDR fallback layer ("DV · HDR10").
 */
export function visualLabel(visual: readonly VisualTag[]): string {
  return VISUAL_TAGS.filter((t) => visual.includes(t))
    .map((t) => VISUAL_LABEL[t])
    .join(" · ");
}

/**
 * Resolved audio languages ("JA", "PT / EN / MULTI"; an untagged release shows the title's
 * original language) and subtitle languages ("EN"), upper-case codes joined with " / ".
 */
export function languageLabels(c: Candidate, meta: MediaMeta): { audio: string; subs: string } {
  const langs = releaseLanguages(c, meta);
  const label = (codes: string[]) => codes.map((l) => l.toUpperCase()).join(" / ");
  return {
    // MULTI only where the name says so; "RUS / EN" already reads as two tracks
    audio: label([...langs.audio, ...(c.parsed.languages.includes("multi") ? ["multi"] : [])]),
    subs: label(langs.subtitles),
  };
}

/** one line of plain text: no line breaks or control characters from release names */
const oneLine = (s: string) => stripControl(s.replace(/[\r\n\t]+/g, " "));

/** Every template field's text for this stream. */
export function streamFields(c: Candidate, ctx: FormatContext): Record<StreamField, string> {
  const p = c.parsed;
  const file = c.file;
  const state = cacheState(c);
  const audioFormats = p.audio.map((a) => AUDIO_LABEL[a]).join(" ");
  const channels = p.channels ?? "";
  const { audio: languages, subs } = languageLabels(c, ctx.meta);
  const size = file?.sizeBytes ?? c.result.sizeBytes;
  const rate = bitrateMbps(c, ctx.meta, ctx.req.type === "movie", false);
  const fields: Record<StreamField, string> = {
    tag: serviceTag(ctx.debrid, state),
    service: ctx.debrid ? SERVICE_SHORT[ctx.debrid] : "",
    cache: CACHE_GLYPH[state],
    cacheText: CACHE_TEXT[state],
    addon: ctx.addonName,
    resolution: p.resolution === "unknown" ? "" : p.resolution,
    hdr: hdrMarker(p.visual),
    source: SOURCE_LABEL[p.source],
    codec: CODEC_LABEL[p.codec],
    visual: visualLabel(p.visual),
    audio: [audioFormats, channels].filter(Boolean).join(" "),
    audioFormats,
    channels,
    languages,
    subs,
    size: size !== null ? formatBytes(size) : "",
    bitrate: rate !== null ? `${rate.toFixed(1)} Mb/s` : "",
    seeders: c.result.seeders !== null ? String(c.result.seeders) : "",
    group: p.group ?? "",
    indexer: c.result.origin ?? "",
    // which configured sources returned it (shows what each source contributes)
    sources: c.result.origins?.join(", ") ?? "",
    pack: packText(c),
    library: c.inLibrary ? LIBRARY_TEXT : "",
    file: file ? basename(file.name) : c.result.title,
    release: c.result.title,
  };
  for (const key of Object.keys(fields) as StreamField[]) fields[key] = oneLine(fields[key]);
  return fields;
}
