/**
 * Stremio stream formatting. The name (left column) and description come from the addon's
 * stream style (FilterProfile.format: a ready-made style or custom templates, see
 * src/shared/stream-format.ts) filled with the stream's facts (stream-fields.ts). Default:
 * "[TB⚡] FlareStream" over "2160p DV", then release, quality, audio + languages,
 * size/seeders/origin and pack lines. Formatting runs when serving, never in the pool.
 */
import {
  PRESET_TEMPLATES,
  parseStreamTemplate,
  templatesFor,
  type StreamTemplates,
} from "@shared/stream-format.ts";
import { VISUAL_TAGS } from "@shared/filters.ts";
import { finishText, renderTemplate, type TemplateNode } from "@shared/stream-template.ts";
import type {
  Candidate,
  FormatContext,
  MediaType,
  ParsedRelease,
  StremioStream,
} from "../core/types.ts";
import { streamFields } from "./stream-fields.ts";
import { basename } from "./text.ts";

export {
  CACHE_GLYPH,
  CACHE_TEXT,
  cacheState,
  formatBytes,
  LIBRARY_NOTE,
  languageLabels,
  SERVICE_SHORT,
  serviceTag,
  visualLabel,
  type CacheState,
} from "./stream-fields.ts";

/** caps on what a template can produce (Stremio shows plain text; keep it bounded) */
export const NAME_LIMITS = { lines: 4, chars: 200 } as const;
export const DESCRIPTION_LIMITS = { lines: 30, chars: 2000 } as const;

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

interface Parsed {
  name: TemplateNode[];
  description: TemplateNode[];
}

/** parsed templates by source text (a handful of styles per Worker; bounded anyway) */
const parsedCache = new Map<string, Parsed | null>();
const PARSED_CACHE_MAX = 64;

function parseBoth(t: StreamTemplates): Parsed | null {
  const key = `${t.name}\u0000${t.description}`;
  const hit = parsedCache.get(key);
  if (hit !== undefined) return hit;
  const name = parseStreamTemplate(t.name);
  const description = parseStreamTemplate(t.description);
  const parsed =
    name.ok && description.ok ? { name: name.nodes, description: description.nodes } : null;
  if (parsedCache.size >= PARSED_CACHE_MAX) parsedCache.clear();
  parsedCache.set(key, parsed);
  return parsed;
}

/** the style's parsed templates; a custom template that doesn't parse falls back to Default */
function templates(ctx: FormatContext): Parsed {
  return parseBoth(templatesFor(ctx.format)) ?? (parseBoth(PRESET_TEMPLATES.default) as Parsed);
}

export function formatStream(candidate: Candidate, ctx: FormatContext): StremioStream {
  const file = candidate.file;
  const values = streamFields(candidate, ctx);
  const t = templates(ctx);
  const name =
    finishText(renderTemplate(t.name, values), NAME_LIMITS.lines, NAME_LIMITS.chars) ||
    values.addon;
  const description = finishText(
    renderTemplate(t.description, values),
    DESCRIPTION_LIMITS.lines,
    DESCRIPTION_LIMITS.chars,
  );

  const filename = file ? basename(file.name) : candidate.result.title;
  const behaviorHints: NonNullable<StremioStream["behaviorHints"]> = {
    bingeGroup: bingeGroup(candidate, ctx.req.type),
    filename,
  };
  if (file) behaviorHints.videoSize = file.sizeBytes;
  // the hash of the very file that plays, so subtitle addons can match subtitles exactly
  if (file?.videoHash) behaviorHints.videoHash = file.videoHash;
  if (notWebReady(candidate, NOT_WEB_READY_POLICY)) behaviorHints.notWebReady = true;

  return { name, description, url: ctx.playUrl, behaviorHints };
}
