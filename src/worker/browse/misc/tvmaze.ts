/**
 * "Airing Tonight": TVmaze's keyless schedules for one country and day, broadcast
 * (GET https://api.tvmaze.com/schedule?country=US&date=YYYY-MM-DD) and streaming
 * (GET /schedule/web?country=…&date=…, show under _embedded), merged into one row per show (its
 * first episode of the day), in airing order, news and talk shows left out. The day is the
 * country's own date. TVmaze allows 20 requests per 10 s per IP and every addon on a
 * datacenter shares one egress, so each (country, day) row (two calls) is kept in the Cache API for
 * SCHEDULE_TTL_S.
 *
 * Ids: the show's IMDb id when TVmaze has it, else "tvdb:<id>" (served by this addon); shows
 * with neither are left out.
 */
import { SCHEDULE_COUNTRIES } from "@shared/browse.ts";
import { edgeJson } from "../../lib/edge-cache.ts";
import { fetchJson } from "../../lib/http.ts";
import type { BrowseCtx, MetaPreview } from "../types.ts";

export const TVMAZE_API = "https://api.tvmaze.com";
export const SCHEDULE_TTL_S = 3600;
export const TVMAZE_TIMEOUT_MS = 6000;
/** most shows in the row (the catalog is not paged) */
export const MAX_SCHEDULE_ITEMS = 100;
/** Cache API namespace of schedule rows (MetaPreview[]): bump when the stored shape changes */
export const TVMAZE_EDGE_NS = "browse-tvmaze-v1";
const SKIPPED_TYPES = new Set(["news", "talk show"]);

/** Time zone that decides "today" per country (others: UTC). */
export const COUNTRY_TIME_ZONES: Record<string, string> = {
  US: "America/New_York",
  GB: "Europe/London",
  CA: "America/Toronto",
  AU: "Australia/Sydney",
  JP: "Asia/Tokyo",
  KR: "Asia/Seoul",
  DE: "Europe/Berlin",
  FR: "Europe/Paris",
};

interface TvmazeShow {
  id?: number;
  name?: string;
  type?: string | null;
  genres?: string[];
  premiered?: string | null;
  summary?: string | null;
  image?: { medium?: string | null; original?: string | null } | null;
  externals?: { imdb?: string | null; thetvdb?: number | null } | null;
}

interface TvmazeEpisode {
  airstamp?: string | null;
  /** broadcast schedule */
  show?: TvmazeShow;
  /** streaming schedule */
  _embedded?: { show?: TvmazeShow } | null;
}

const showOf = (e: TvmazeEpisode) => e.show ?? e._embedded?.show;

/** The country a request is for: a known genre option, else the settings region. */
export function scheduleCountry(genre: string | null, region: string): string {
  if (genre && (SCHEDULE_COUNTRIES as readonly string[]).includes(genre)) return genre;
  return region;
}

/** "YYYY-MM-DD" in the country's time zone. */
export function localDate(country: string, now: number): string {
  const timeZone = COUNTRY_TIME_ZONES[country] ?? "UTC";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(now));
}

/** Plain text of TVmaze's HTML summary. */
export function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function preview(show: TvmazeShow): MetaPreview | null {
  const imdb = show.externals?.imdb;
  const tvdb = show.externals?.thetvdb;
  const id = imdb && /^tt\d+$/.test(imdb) ? imdb : tvdb ? `tvdb:${tvdb}` : null;
  const name = show.name?.trim();
  if (!id || !name) return null;
  const out: MetaPreview = { id, type: "series", name };
  const poster = show.image?.medium ?? show.image?.original;
  if (poster) out.poster = poster;
  const description = show.summary ? plainText(show.summary) : "";
  if (description) out.description = description;
  const year = show.premiered?.slice(0, 4);
  if (year && /^\d{4}$/.test(year)) out.releaseInfo = year;
  if (show.genres?.length) out.genres = show.genres;
  return out;
}

/** The schedule's shows as previews: first airing per show, in airing order. */
export function scheduleToPreviews(episodes: readonly TvmazeEpisode[]): MetaPreview[] {
  const sorted = episodes
    .map((e, i) => ({ show: showOf(e), i, t: Date.parse(e.airstamp ?? "") }))
    .filter(({ show }) => show && !SKIPPED_TYPES.has((show.type ?? "").toLowerCase()))
    .sort((a, b) => (a.t || 0) - (b.t || 0) || a.i - b.i);
  const seen = new Set<string>();
  const out: MetaPreview[] = [];
  for (const { show } of sorted) {
    const p = show ? preview(show) : null;
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
    if (out.length >= MAX_SCHEDULE_ITEMS) break;
  }
  return out;
}

/** Tonight's shows in a country. */
export async function schedule(country: string, ctx: BrowseCtx): Promise<MetaPreview[]> {
  const date = localDate(country, ctx.now);
  const store = edgeJson(ctx.edge, ctx.origin, TVMAZE_EDGE_NS);
  const key = `${country}:${date}`;
  const hit = await store.get<MetaPreview[]>(key);
  if (Array.isArray(hit)) return hit;
  const day = async (path: string) => {
    const url = new URL(`${TVMAZE_API}${path}`);
    url.searchParams.set("country", country);
    url.searchParams.set("date", date);
    const body = await fetchJson<TvmazeEpisode[] | null>(url.toString(), {
      label: "TVmaze",
      timeoutMs: TVMAZE_TIMEOUT_MS,
      retries: 1,
      signal: ctx.signal,
      fetch: ctx.fetch,
    });
    return Array.isArray(body) ? body : [];
  };
  const [tv, web] = await Promise.allSettled([day("/schedule"), day("/schedule/web")]);
  if (tv.status === "rejected" && web.status === "rejected") throw tv.reason;
  const episodes = [
    ...(tv.status === "fulfilled" ? tv.value : []),
    ...(web.status === "fulfilled" ? web.value : []),
  ];
  // a half answer is served but not kept, so the next request asks again
  const complete = tv.status === "fulfilled" && web.status === "fulfilled";
  const metas = scheduleToPreviews(episodes);
  if (complete && metas.length > 0) await store.put(key, metas, SCHEDULE_TTL_S);
  return metas;
}
