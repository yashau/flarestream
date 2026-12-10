/**
 * The episode list of an anime meta. Episodes are numbered within the entry (one season /
 * cour), as Kitsu and MyAnimeList count them, and their ids are the entry's id plus
 * the episode ("kitsu:<id>:<n>"): what our stream route and other anime stream addons resolve.
 *
 * - How many: what the meta counts (aired so far for an airing show, else the total; Kitsu
 *   lists placeholder episodes far ahead, so its list alone never sets an airing show's count).
 * - Details: Kitsu episodes (title, synopsis, air date, thumbnail), then another service's
 *   titled episodes when given.
 * - Dates: Kitsu's air date, else the start date plus a week per episode (never later than now
 *   or the end date), so aired episodes show as available.
 * - The next episode of an airing show is listed with its air time (unavailable until then);
 *   no other episode dated after now is listed.
 * - Specials (OVA / special entries, or entries the id index files under TVDB season 0) are
 *   season 0; everything else season 1.
 * - Absolute numbering: entries the index places in an absolutely numbered show (TVDB season
 *   -1) with an offset show the absolute number in the title ("Episode 3 (#27)").
 */
import type { MetaVideo } from "../types.ts";
import type { KitsuEpisode } from "./kitsu.ts";

const WEEK_MS = 7 * 86_400_000;
/** most episodes listed (long runners keep the newest) */
export const MAX_VIDEOS = 2000;

export interface VideoSource {
  /** id prefix of the episode ids, e.g. "kitsu:7442" */
  baseId: string;
  /**
   * episodes aired (airing show) or in total: never more are listed, except `next`
   * (null = unknown: as many as Kitsu lists)
   */
  count: number | null;
  kitsu: KitsuEpisode[];
  /** another service's titled episodes ("Episode 3 - Title") */
  streaming: { title?: string | null; thumbnail?: string | null }[];
  /** YYYY-MM-DD */
  startDate: string | null;
  endDate: string | null;
  next: { episode: number; airingAt: number } | null;
  special: boolean;
  /** absolute number of the entry's episode 1, minus 1 (null: not absolutely numbered) */
  absoluteOffset: number | null;
  now: number;
}

function streamingByNumber(src: VideoSource): Map<number, { title?: string; thumbnail?: string }> {
  const out = new Map<number, { title?: string; thumbnail?: string }>();
  for (const s of src.streaming) {
    const m = /^Episode\s+(\d+)\s*(?:[-:–]\s*(.*))?$/i.exec(s.title?.trim() ?? "");
    if (!m) continue;
    const n = Number(m[1]);
    if (out.has(n)) continue;
    out.set(n, {
      ...(m[2]?.trim() ? { title: m[2].trim() } : {}),
      ...(s.thumbnail ? { thumbnail: s.thumbnail } : {}),
    });
  }
  return out;
}

const dayMs = (d: string | null) => (d ? Date.parse(`${d.slice(0, 10)}T00:00:00Z`) : NaN);

export function buildVideos(src: VideoSource): MetaVideo[] {
  const kitsu = new Map(src.kitsu.map((e) => [e.number, e]));
  const streaming = streamingByNumber(src);
  const kitsuMax = src.kitsu.reduce((m, e) => Math.max(m, e.number), 0);
  const count = src.count ?? kitsuMax;
  const total = src.next && src.next.episode > count ? src.next.episode : count;
  const start = dayMs(src.startDate);
  const end = dayMs(src.endDate);
  const latest = Math.min(src.now, Number.isFinite(end) ? end : src.now);
  const season = src.special ? 0 : 1;
  const out: MetaVideo[] = [];
  for (let n = Math.max(1, total - MAX_VIDEOS + 1); n <= total; n++) {
    const k = kitsu.get(n);
    const s = streaming.get(n);
    const upcoming = src.next?.episode === n;
    let released: number;
    if (upcoming && src.next) released = src.next.airingAt * 1000;
    else if (k?.airdate && Number.isFinite(dayMs(k.airdate))) released = dayMs(k.airdate);
    else if (Number.isFinite(start)) released = Math.min(start + (n - 1) * WEEK_MS, latest);
    else released = src.now;
    // a later air date (Kitsu dates some episodes ahead) is not aired: only `next` is listed early
    if (!upcoming && released > src.now) continue;
    const base = k?.title ?? s?.title ?? `Episode ${n}`;
    const title = src.absoluteOffset ? `${base} (#${n + src.absoluteOffset})` : base;
    const thumbnail = k?.thumbnail ?? s?.thumbnail;
    out.push({
      id: `${src.baseId}:${n}`,
      title,
      season,
      episode: n,
      released: new Date(released).toISOString(),
      ...(k?.overview ? { overview: k.overview } : {}),
      ...(thumbnail ? { thumbnail } : {}),
      ...(k?.length ? { runtime: `${k.length} min` } : {}),
      ...(upcoming ? { available: false } : {}),
    });
  }
  return out;
}
