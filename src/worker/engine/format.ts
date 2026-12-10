/**
 * Stremio stream formatting: compact left column (service tag + addon + resolution) and a
 * multi-line description: release, quality, audio + audio/subtitle languages, size/seeders/
 * origin, pack note.
 */
import type {
  Candidate,
  FormatContext,
  MediaMeta,
  MediaType,
  ParsedRelease,
  StremioStream,
} from "../core/types.ts";
import type { DebridProviderId } from "@shared/api.ts";
import type { AudioTag, Codec, Resolution, Source, VisualTag } from "@shared/filters.ts";
import { VISUAL_TAGS } from "@shared/filters.ts";
import { BYTES_PER_GB } from "./rank.ts";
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

/** short service names in the stream name's tag: "[TB⚡]", "[RD❓]" */
export const SERVICE_SHORT: Record<DebridProviderId, string> = {
  torbox: "TB",
  realdebrid: "RD",
};

/** description line of a torrent already in the person's debrid account */
export const LIBRARY_NOTE = "📚 In your library";

const RESOLUTION_LABEL: Record<Resolution, string> = {
  "2160p": "2160p",
  "1440p": "1440p",
  "1080p": "1080p",
  "720p": "720p",
  "576p": "576p",
  "480p": "480p",
  unknown: "SD?",
};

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

function packNote(c: Candidate): string | null {
  const p = c.parsed;
  if (p.isComplete && p.seasons.length === 0) return "📦 Complete series";
  if (p.isPack && p.seasons.length > 1) {
    return `📦 Seasons ${span(p.seasons)} pack${p.isComplete ? " (complete)" : ""}`;
  }
  if (p.isPack && p.seasons.length === 1) return `📦 Season ${span(p.seasons)} pack`;
  if (p.episodes.length > 1) return `📦 Episodes ${span(p.episodes)}`;
  return null;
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
function hdrMarker(visual: readonly VisualTag[]): string {
  if (visual.includes("dv")) return "DV";
  if (visual.includes("hdr10plus")) return "HDR10+";
  if (visual.some((t) => t === "hdr10" || t === "hdr" || t === "hlg")) return "HDR";
  return "";
}

/**
 * Left column in Stremio: "[TB⚡] FlareStream\n2160p DV": the service tag (see serviceTag),
 * the addon name, then the resolution and the strongest HDR marker.
 */
export function shortName(c: Candidate, addonName: string, debrid?: DebridProviderId): string {
  const quality = [RESOLUTION_LABEL[c.parsed.resolution], hdrMarker(c.parsed.visual)];
  const tag = serviceTag(debrid, cacheState(c));
  return `${tag} ${addonName}\n${quality.filter(Boolean).join(" ")}`;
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
 * When to set behaviorHints.notWebReady (tells Stremio Web to play through its streaming
 * server instead of the browser's video element).
 * - "never": debrid links are direct HTTPS files; the flag would make Stremio Web refuse them
 *   when no local streaming server runs, and native apps play them anyway.
 * - "non-web-formats": flag containers/codecs/audio a browser usually can't decode.
 */
export type NotWebReadyPolicy = "never" | "non-web-formats";
export const NOT_WEB_READY_POLICY: NotWebReadyPolicy = "never";

const WEB_CONTAINERS = /\.(?:mp4|webm|mov)$/i;
const WEB_AUDIO = new Set(["aac", "opus", "mp3", "flac"]);

export function notWebReady(c: Candidate, policy: NotWebReadyPolicy): boolean {
  if (policy === "never") return false;
  const p = c.parsed;
  const name = c.file?.name ?? "";
  // without a known file name the container is unknown: assume the common case (MKV)
  if (!WEB_CONTAINERS.test(name)) return true;
  if (p.codec !== "avc" && p.codec !== "av1") return true;
  return p.audio.some((a) => !WEB_AUDIO.has(a));
}

/**
 * A release holding more than one episode: season pack, multi-season pack, complete series or
 * a multi-episode release (the "📦" note). Its next episode is usually in the same torrent.
 */
export function isPackRelease(p: ParsedRelease): boolean {
  return p.isPack || p.isComplete || p.episodes.length > 1;
}

/**
 * Short stable digest of an info hash (FNV-1a, 32 bits, 8 hex chars): tells one torrent from
 * the others in a stream list without printing the hash itself.
 */
export function hashDigest(infoHash: string): string {
  let h = 0x811c9dc5;
  for (const ch of infoHash.toLowerCase()) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * Stremio and Nuvio pick the next episode's stream by an exact bingeGroup match:
 * - a series pack: that very torrent ("flarestream|pack|<digest of the hash>"), so the next
 *   episode plays from the pack the person chose;
 * - any other release: the quality key plus the release group when the name has one, so the
 *   next episode stays with the same release team, else with an equivalent quality.
 */
export function bingeGroup(c: Candidate, type: MediaType = "series"): string {
  const p = c.parsed;
  if (type === "series" && isPackRelease(p)) return `flarestream|pack|${hashDigest(c.infoHash)}`;
  const visual = VISUAL_TAGS.filter((t) => p.visual.includes(t)).join("+") || "sdr";
  const key = `flarestream|${p.resolution}|${p.source}|${visual}|${p.codec}`;
  const group = (p.group ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  return group ? `${key}|${group}` : key;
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

export function formatStream(candidate: Candidate, ctx: FormatContext): StremioStream {
  const p = candidate.parsed;
  const file = candidate.file;

  const quality = [
    p.resolution === "unknown" ? "" : p.resolution,
    SOURCE_LABEL[p.source],
    CODEC_LABEL[p.codec],
    visualLabel(p.visual),
  ].filter(Boolean);

  const audio = [...p.audio.map((a) => AUDIO_LABEL[a]), p.channels ?? ""].filter(Boolean).join(" ");
  const { audio: audioLangs, subs } = languageLabels(candidate, ctx.meta);
  const audioLine = [
    audio ? `🔊 ${audio}` : "",
    audioLangs ? `🌐 ${audioLangs}` : "",
    subs ? `💬 ${subs}` : "",
  ].filter(Boolean);

  const size = file?.sizeBytes ?? candidate.result.sizeBytes;
  const stats = [
    size !== null ? `💾 ${formatBytes(size)}` : "",
    candidate.result.seeders !== null ? `👤 ${candidate.result.seeders}` : "",
    candidate.result.origin ? `🔎 ${candidate.result.origin}` : "",
    // which configured sources returned it (shows what each source contributes)
    candidate.result.origins?.length ? `📡 ${candidate.result.origins.join(", ")}` : "",
  ].filter(Boolean);

  const lines = [
    file ? basename(file.name) : candidate.result.title,
    quality.join(" • "),
    audioLine.join(" • "),
    stats.join(" • "),
    packNote(candidate) ?? "",
    candidate.inLibrary ? LIBRARY_NOTE : "",
  ].filter(Boolean);

  const filename = file ? basename(file.name) : candidate.result.title;
  const behaviorHints: NonNullable<StremioStream["behaviorHints"]> = {
    bingeGroup: bingeGroup(candidate, ctx.req.type),
    filename,
  };
  if (file) behaviorHints.videoSize = file.sizeBytes;
  // the hash of the very file that plays, so subtitle addons can match subtitles exactly
  if (file?.videoHash) behaviorHints.videoHash = file.videoHash;
  if (notWebReady(candidate, NOT_WEB_READY_POLICY)) behaviorHints.notWebReady = true;

  return {
    name: shortName(candidate, ctx.addonName, ctx.debrid),
    description: lines.join("\n"),
    url: ctx.playUrl,
    behaviorHints,
  };
}
