/**
 * Meta and streams for library items without an IMDb id ("fslib:<group key>"). The files
 * of the group's torrents become the videos (series) and the streams; every stream plays
 * through the normal /play route with the file as a hint.
 *
 * Video ids: "fslib:<key>:s<S>e<E>" (an episode: every file of it, from every torrent),
 * "fslib:<key>:f<hash>.<file id>" (a file without episode numbers), "fslib:<key>:t<hash>"
 * (a whole torrent whose files the provider doesn't list, e.g. Real-Debrid).
 */
import type { DebridFile, MediaType, ParsedRelease, StremioStream } from "../core/types.ts";
import type { DebridProviderId } from "@shared/api.ts";
import { isVideoName } from "../debrid/common.ts";
import { serviceTag } from "../engine/format.ts";
import { playUrl } from "../pipeline.ts";
import { FSLIB_PREFIX, type LibraryEntry, type LibraryGroup } from "./groups.ts";
import type { Mapping } from "./mapping.ts";

/** torrents of one group whose files are listed (one availability call) */
export const MAX_GROUP_TORRENTS = 30;
const GB = 1024 ** 3;

export interface FslibId {
  key: string;
  /** undefined: the item itself (movie, or the whole series) */
  video?:
    | { kind: "episode"; season: number; episode: number }
    | { kind: "file"; hash: string; fileId: string }
    | { kind: "torrent"; hash: string };
}

export function parseFslibId(raw: string): FslibId | null {
  if (!raw.startsWith(FSLIB_PREFIX)) return null;
  const [key, video, ...rest] = raw.slice(FSLIB_PREFIX.length).split(":");
  if (!key || !/^[a-z0-9.-]{1,160}$/.test(key) || rest.length > 0) return null;
  if (video === undefined) return { key };
  const ep = /^s(\d{1,4})e(\d{1,5})$/.exec(video);
  if (ep) return { key, video: { kind: "episode", season: Number(ep[1]), episode: Number(ep[2]) } };
  const file = /^f([0-9a-f]{40})\.([\w-]{1,40})$/.exec(video);
  if (file)
    return { key, video: { kind: "file", hash: file[1] as string, fileId: file[2] as string } };
  const torrent = /^t([0-9a-f]{40})$/.exec(video);
  if (torrent) return { key, video: { kind: "torrent", hash: torrent[1] as string } };
  return null;
}

/** One playable thing: a listed file of a torrent, or the whole torrent (files unknown). */
export interface LibraryVideo {
  entry: LibraryEntry;
  file: DebridFile | null;
  /** season/episode from the file name, else the torrent name; null = no episode numbers */
  season: number | null;
  episode: number | null;
  name: string;
  size: number | null;
}

const base = (name: string) => name.split("/").pop() ?? name;

/** the group's playable videos; `files` by hash (absent: the provider lists none) */
export function groupVideos(
  group: LibraryGroup,
  files: ReadonlyMap<string, DebridFile[] | undefined>,
  parse: (name: string) => ParsedRelease,
): LibraryVideo[] {
  const out: LibraryVideo[] = [];
  for (const entry of group.entries.slice(0, MAX_GROUP_TORRENTS)) {
    const listed = files.get(entry.item.hash)?.filter((f) => isVideoName(f.name));
    if (!listed?.length) {
      const single = entry.parsed.episodes.length === 1;
      out.push({
        entry,
        file: null,
        season: single ? (entry.parsed.seasons[0] ?? 1) : null,
        episode: single ? (entry.parsed.episodes[0] as number) : null,
        name: entry.item.name,
        size: entry.item.size,
      });
      continue;
    }
    for (const file of listed) {
      const p = parse(base(file.name));
      if (p.isExtra) continue;
      const episode = p.episodes[0] ?? (listed.length === 1 ? entry.parsed.episodes[0] : undefined);
      const season = p.seasons[0] ?? entry.parsed.seasons[0] ?? (episode !== undefined ? 1 : null);
      out.push({
        entry,
        file,
        season: episode !== undefined ? season : null,
        episode: episode ?? null,
        name: base(file.name),
        size: file.sizeBytes > 0 ? file.sizeBytes : null,
      });
    }
  }
  return out;
}

export function videoId(key: string, v: LibraryVideo): string {
  const id = `${FSLIB_PREFIX}${key}`;
  if (v.season !== null && v.episode !== null) return `${id}:s${v.season}e${v.episode}`;
  if (v.file) return `${id}:f${v.entry.item.hash}.${v.file.id}`;
  return `${id}:t${v.entry.item.hash}`;
}

export interface StremioVideo {
  id: string;
  title: string;
  released: string;
  season: number;
  episode: number;
}

export interface StremioMeta {
  id: string;
  type: MediaType;
  name: string;
  poster?: string;
  posterShape: "poster";
  releaseInfo?: string;
  description: string;
  videos?: StremioVideo[];
  behaviorHints?: { defaultVideoId: string };
}

export function libraryMeta(
  group: LibraryGroup,
  mapping: Mapping | null,
  videos: readonly LibraryVideo[],
  placeholderPoster?: string,
): StremioMeta {
  const id = `${FSLIB_PREFIX}${group.key}`;
  const year = mapping?.year ?? group.year;
  const n = group.entries.length;
  const meta: StremioMeta = {
    id,
    type: group.type,
    name: mapping?.name ?? group.title,
    posterShape: "poster",
    description: `In your debrid library (${n} ${n === 1 ? "torrent" : "torrents"})`,
  };
  const poster = mapping?.poster ?? placeholderPoster;
  if (poster) meta.poster = poster;
  if (year !== null) meta.releaseInfo = String(year);
  if (group.type === "movie") {
    meta.behaviorHints = { defaultVideoId: id };
    return meta;
  }
  const byId = new Map<string, StremioVideo>();
  let extra = 0;
  for (const v of videos) {
    const vid = videoId(group.key, v);
    if (byId.has(vid)) continue;
    const numbered = v.season !== null && v.episode !== null;
    byId.set(vid, {
      id: vid,
      title: numbered ? `Episode ${v.episode}` : v.name,
      released: v.entry.item.added ?? new Date(0).toISOString(),
      // files without episode numbers are listed as specials (season 0)
      season: numbered ? (v.season as number) : 0,
      episode: numbered ? (v.episode as number) : ++extra,
    });
  }
  meta.videos = [...byId.values()].sort((a, b) => a.season - b.season || a.episode - b.episode);
  return meta;
}

/** the videos a stream request asks for: one video id, or the whole item */
export function selectVideos(
  key: string,
  videos: readonly LibraryVideo[],
  id: FslibId,
): LibraryVideo[] {
  const want = id.video;
  if (!want) return [...videos];
  if (want.kind === "episode") {
    return videos.filter((v) => v.season === want.season && v.episode === want.episode);
  }
  return videos.filter(
    (v) =>
      videoId(key, v) ===
      `${FSLIB_PREFIX}${key}:${want.kind === "file" ? `f${want.hash}.${want.fileId}` : `t${want.hash}`}`,
  );
}

export function libraryStream(
  v: LibraryVideo,
  ctx: {
    origin: string;
    token: string;
    addonName: string;
    parse: (name: string) => ParsedRelease;
    debrid?: DebridProviderId;
  },
): StremioStream {
  const p = ctx.parse(v.name);
  const res = p.resolution === "unknown" ? "" : `\n${p.resolution}`;
  const size = v.size !== null ? `\n💾 ${(v.size / GB).toFixed(2)} GB` : "";
  const stream: StremioStream = {
    // in the person's own account: plays at once, like a cached release
    name: `${serviceTag(ctx.debrid, "cached")} ${ctx.addonName}${res}`,
    description: `${v.name}${v.file ? `\n📦 ${v.entry.item.name}` : ""}${size}\n📚 In your library`,
    url: playUrl(ctx.origin, ctx.token, v.entry.item.hash, v.name, {
      s: v.season !== null && v.episode !== null ? v.season : null,
      e: v.season !== null && v.episode !== null ? v.episode : null,
      f: v.file?.id ?? null,
    }),
    behaviorHints: { bingeGroup: `flarestream|fslib|${v.entry.item.hash}`, filename: v.name },
  };
  if (v.size !== null && stream.behaviorHints) stream.behaviorHints.videoSize = v.size;
  if (v.file?.videoHash && stream.behaviorHints) {
    stream.behaviorHints.videoHash = v.file.videoHash;
  }
  return stream;
}

/** the group with this key and type among the library's groups */
export function findGroup(
  groups: readonly LibraryGroup[],
  type: MediaType,
  key: string,
): LibraryGroup | null {
  return groups.find((g) => g.type === type && g.key === key) ?? null;
}
