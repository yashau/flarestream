/**
 * What a debrid account's library listing is made of (sources/debrid-library.ts reads it
 * through the provider module's fetchLibrary, the library catalog groups it), and the
 * helpers provider modules use to build it.
 */
import { normalizeInfoHash } from "../sources/infohash.ts";
import { isVideoName } from "./common.ts";

export interface LibraryItem {
  hash: string;
  name: string;
  size: number | null;
  /** when the torrent was added to the account (ISO 8601); absent/null = unknown */
  added?: string | null;
  /**
   * the provider's torrent id, for services whose library files are read per torrent
   * (DebridModule.libraryFiles); absent otherwise and on older cached listings
   */
  id?: string;
  /** video files in the torrent (when the listing has file lists); absent = unknown */
  videos?: number;
  /** the largest video file's name, when files are listed */
  largestVideo?: string | null;
  /** the files are episodes: two or more, or the largest one, named like one (S01E02, 1x02, E02) */
  episodic?: boolean;
}

/** a file of a library listing, as the provider names it */
export interface ListedFile {
  name?: unknown;
  short_name?: unknown;
  size?: unknown;
  mimetype?: unknown;
}

const num = (v: unknown) => (typeof v === "number" && v > 0 ? v : null);

function date(v: unknown): string | null {
  const ms = typeof v === "string" ? Date.parse(v) : Number.NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** a listing row, or null when its hash or name is unusable */
export function libraryItem(
  hash: unknown,
  name: unknown,
  size: unknown,
  added: unknown,
): LibraryItem | null {
  const h = normalizeInfoHash(typeof hash === "string" ? hash : null);
  if (!h || typeof name !== "string" || !name.trim()) return null;
  return { hash: h, name: name.trim(), size: num(size), added: date(added) };
}

const EPISODE_NAME = /\bS\d{1,2}\s?E\d{1,4}\b|\b\d{1,2}x\d{2,3}\b|\bE(?:p(?:isode)?)?\s?\d{2,4}\b/i;

/** a video file this small doesn't make a torrent a video by itself (intros, trailers) */
export const SMALL_VIDEO_BYTES = 100 * 1024 * 1024;

/**
 * A playable video file: by extension when the name has one (a game's ".bin" is not video
 * whatever its mime type says), else by mime type. Disc images (.iso) are not playable in
 * Stremio/Nuvio and are often not video at all.
 */
function isLibraryVideo(name: string, mimetype: unknown): boolean {
  if (/\.iso$/i.test(name)) return false;
  if (/\.[a-z0-9]{2,4}$/i.test(name)) return isVideoName(name);
  return typeof mimetype === "string" && mimetype.startsWith("video/");
}

/**
 * What a file list says about a torrent; {} when it has none. A torrent counts as video
 * only when its largest file is a video or video files make up most of its size; a game or
 * an installer with a few intro clips has videos: 0.
 */
export function videoFacts(
  files: unknown,
): Pick<LibraryItem, "videos" | "largestVideo" | "episodic"> {
  if (!Array.isArray(files)) return {};
  const all = (files as ListedFile[]).map((f) => {
    const name =
      typeof f.short_name === "string" ? f.short_name : typeof f.name === "string" ? f.name : "";
    return {
      name,
      size: typeof f.size === "number" && f.size > 0 ? f.size : 0,
      video: name !== "" && isLibraryVideo(name, f.mimetype),
    };
  });
  const videos = all.filter((f) => f.video);
  const largestOf = <T extends { size: number }>(list: T[]) =>
    list.reduce<T | null>((best, f) => (!best || f.size > best.size ? f : best), null);
  const total = all.reduce((n, f) => n + f.size, 0);
  const videoBytes = videos.reduce((n, f) => n + f.size, 0);
  const isVideo =
    videos.length > 0 &&
    (total === 0 ||
      largestOf(all)?.video === true ||
      (videoBytes * 2 > total && videos.some((f) => f.size >= SMALL_VIDEO_BYTES)));
  if (!isVideo) return { videos: 0, largestVideo: null, episodic: false };
  const largest = largestOf(videos);
  return {
    videos: videos.length,
    largestVideo: largest ? (largest.name.split("/").pop() ?? largest.name) : null,
    episodic:
      videos.filter((f) => EPISODE_NAME.test(f.name)).length >= 2 ||
      (largest !== null && EPISODE_NAME.test(largest.name)),
  };
}
