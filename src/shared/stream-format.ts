/**
 * Stream text styles (FilterProfile.format): ready-made styles and custom templates for the
 * stream name and description (template language: stream-template.ts). Formatting runs when
 * streams are served, so a change applies at once and never starts a search.
 */
import { z } from "zod";
import { MAX_TEMPLATE_CHARS, parseTemplate, type ParseResult } from "./stream-template.ts";

/** Fields a template can use, with what each holds (shown in the editor). */
export const STREAM_FIELDS = {
  tag: { label: "Service and cache tag", example: "[TB⚡]" },
  service: { label: "Debrid service (TB / RD)", example: "TB" },
  cache: { label: "Cache state icon: ⚡ cached, ⬇️ not cached, ❓ unknown", example: "⚡" },
  cacheText: { label: "Cache state in words", example: "Cached" },
  addon: { label: "The addon's name", example: "FlareStream" },
  resolution: { label: "Resolution (empty when unknown)", example: "2160p" },
  hdr: { label: "Strongest HDR marker (DV, HDR10+, HDR)", example: "DV" },
  source: { label: "Source", example: "BluRay REMUX" },
  codec: { label: "Video codec", example: "HEVC" },
  visual: { label: "Every video tag", example: "DV · HDR10" },
  audio: { label: "Audio formats and channels", example: "Atmos TrueHD 7.1" },
  audioFormats: { label: "Audio formats only", example: "Atmos TrueHD" },
  channels: { label: "Audio channels", example: "7.1" },
  languages: { label: "Audio languages", example: "EN / MULTI" },
  subs: { label: "Subtitle languages", example: "EN" },
  size: { label: "Size of what plays", example: "60.0 GB" },
  bitrate: { label: "Estimated bitrate", example: "57.9 Mb/s" },
  seeders: { label: "Seeders", example: "42" },
  group: { label: "Release group", example: "FGT" },
  indexer: { label: "Where the release was found", example: "TorrentLeech" },
  sources: { label: "Sources that found it", example: "Indexer A, Indexer B" },
  pack: { label: "Pack note", example: "Season 1 pack" },
  library: { label: "Says “In your library” when it is", example: "In your library" },
  file: { label: "File that plays (else the release name)", example: "Movie.2010.mkv" },
  release: { label: "Release (torrent) name", example: "Movie.2010.2160p.REMUX-FGT" },
} as const;

export type StreamField = keyof typeof STREAM_FIELDS;
export const STREAM_FIELD_NAMES = Object.keys(STREAM_FIELDS) as StreamField[];
const FIELD_SET: ReadonlySet<string> = new Set(STREAM_FIELD_NAMES);

export const STREAM_STYLES = ["default", "compact", "tv", "detailed", "custom"] as const;
export type StreamStyle = (typeof STREAM_STYLES)[number];
export type PresetStyle = Exclude<StreamStyle, "custom">;

export interface StreamTemplates {
  name: string;
  description: string;
}

export const STREAM_STYLE_INFO: Record<StreamStyle, { label: string; description: string }> = {
  default: { label: "Default", description: "Icons and every detail on a few lines." },
  compact: { label: "Compact", description: "Short name, two short lines of details." },
  tv: {
    label: "TV-safe (no emoji)",
    description: "Plain text only, for TVs and players that show emoji badly.",
  },
  detailed: { label: "Detailed", description: "Everything known, one fact per line." },
  custom: { label: "Custom", description: "Your own name and description templates." },
};

const RES_OR_SD = "{resolution}{!resolution}SD?{/resolution}";

/** Ready-made templates. Default renders exactly the long-standing stream text. */
export const PRESET_TEMPLATES: Record<PresetStyle, StreamTemplates> = {
  default: {
    name: `{tag} {addon}\n{join:" "}${RES_OR_SD}{|}{hdr}{/join}`,
    description: [
      "{file}",
      '{join:" • "}{resolution}{|}{source}{|}{codec}{|}{visual}{/join}',
      '{join:" • "}{?audio}🔊 {audio}{/audio}{|}{?languages}🌐 {languages}{/languages}{|}{?subs}💬 {subs}{/subs}{/join}',
      '{join:" • "}{?size}💾 {size}{/size}{|}{?seeders}👤 {seeders}{/seeders}{|}{?indexer}🔎 {indexer}{/indexer}{|}{?sources}📡 {sources}{/sources}{/join}',
      "{?pack}📦 {pack}{/pack}",
      "{?library}📚 {library}{/library}",
    ].join("\n"),
  },
  compact: {
    name: `{tag}\n{join:" "}${RES_OR_SD}{|}{hdr}{/join}`,
    description: [
      '{join:" · "}{source}{|}{codec}{|}{audio}{|}{languages}{/join}',
      '{join:" · "}{size}{|}{?seeders}👤 {seeders}{/seeders}{|}{pack}{|}{?library}📚{/library}{/join}',
    ].join("\n"),
  },
  tv: {
    // service and cache state first, like the Default tag, in words: "[TB Cached] FlareStream"
    name: `[{join:" "}{service}{|}{cacheText}{/join}] {addon}\n{join:" "}${RES_OR_SD}{|}{hdr}{/join}`,
    description: [
      "{file}",
      '{join:" | "}{resolution}{|}{source}{|}{codec}{|}{visual}{/join}',
      '{join:" | "}{?audio}Audio {audio}{/audio}{|}{?languages}Lang {languages}{/languages}{|}{?subs}Subs {subs}{/subs}{/join}',
      '{join:" | "}{size}{|}{?seeders}{seeders} seeders{/seeders}{|}{indexer}{/join}',
      '{join:" | "}{pack}{|}{library}{/join}',
    ].join("\n"),
  },
  detailed: {
    name: `{tag} {addon}\n{join:" "}${RES_OR_SD}{|}{hdr}{/join}`,
    description: [
      "📄 {file}",
      '{join:" • "}{resolution}{|}{source}{|}{codec}{|}{visual}{/join}',
      "{?audioFormats}🔊 {audioFormats}{/audioFormats}{?channels} {channels}{/channels}",
      "{?languages}🌐 Audio: {languages}{/languages}",
      "{?subs}💬 Subtitles: {subs}{/subs}",
      '{join:" • "}{?size}💾 {size}{/size}{|}{?bitrate}📈 {bitrate}{/bitrate}{/join}',
      '{join:" • "}{?seeders}👤 {seeders} seeders{/seeders}{|}{?group}🏷️ {group}{/group}{/join}',
      "{?indexer}🔎 {indexer}{/indexer}",
      "{?sources}📡 {sources}{/sources}",
      "{?pack}📦 {pack}{/pack}",
      "{?library}📚 {library}{/library}",
    ].join("\n"),
  },
};

/** Parses a template against the stream fields. */
export function parseStreamTemplate(src: string): ParseResult {
  return parseTemplate(src, FIELD_SET);
}

/** What is wrong with a template, or null when it is fine. */
export function templateProblem(src: string): string | null {
  const r = parseStreamTemplate(src);
  return r.ok ? null : r.error;
}

const templateText = z.string().max(MAX_TEMPLATE_CHARS);

export const streamFormatSchema = z
  .object({
    style: z.enum(STREAM_STYLES),
    /** custom templates; kept while a ready-made style is chosen, so switching back loses nothing */
    name: templateText.optional(),
    description: templateText.optional(),
  })
  .superRefine((v, ctx) => {
    for (const key of ["name", "description"] as const) {
      const src = v[key];
      if (v.style === "custom" && key === "name" && !src?.trim()) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "A custom style needs a name template",
        });
        continue;
      }
      const problem = src ? templateProblem(src) : null;
      if (problem) ctx.addIssue({ code: "custom", path: [key], message: problem });
    }
  });
export type StreamFormat = z.infer<typeof streamFormatSchema>;

/** The templates a format renders with (absent or invalid custom: Default). */
export function templatesFor(format: StreamFormat | undefined): StreamTemplates {
  const style = format?.style ?? "default";
  if (style !== "custom") return PRESET_TEMPLATES[style];
  return { name: format?.name ?? "", description: format?.description ?? "" };
}
