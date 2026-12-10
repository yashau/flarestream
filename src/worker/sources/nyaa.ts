/**
 * Nyaa (anime torrents) through its RSS search: GET {url}/?page=rss&q=<query>&c=<category>&f=<filter>.
 * Each <item> carries the release title, the .torrent link and Nyaa's own fields:
 *   <nyaa:seeders>, <nyaa:leechers>, <nyaa:downloads>, <nyaa:infoHash>, <nyaa:categoryId>,
 *   <nyaa:size> ("1.4 GiB"), <nyaa:trusted>, <nyaa:remake>.
 * The url is configurable so a mirror can be used. Nyaa ANDs the query words, so
 * "Show 05" finds "[Group] Show - 05 [1080p]".
 */
import {
  NYAA_DEFAULT_CATEGORIES,
  NYAA_DEFAULT_URL,
  SOURCE_TIMEOUT_DEFAULT_MS,
} from "@shared/sources.ts";
import type { MediaMeta, MediaRequest, SourceResult } from "../core/types.ts";
import { fetchText } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { normalizeInfoHash } from "./infohash.ts";
import { dedupeResults, searchTitle } from "./source-helpers.ts";
import type { SourceFactory } from "./registry.ts";

/** most RSS requests one search makes (queries x categories) */
export const NYAA_MAX_REQUESTS = 6;
/** RSS answers are cached this long (Nyaa asks clients not to hammer it) */
export const NYAA_CACHE_TTL_S = 15 * 60;
/** titles (main + aliases) searched */
const MAX_TITLES = 2;

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Latin-script titles only: Nyaa release names are romanised. */
function searchTitles(meta: MediaMeta): string[] {
  const out: string[] = [];
  for (const t of [meta.title, ...meta.aliases]) {
    const s = searchTitle(t);
    if (!s || !/^[\x20-\x7e]+$/.test(s)) continue;
    if (out.some((o) => o.toLowerCase() === s.toLowerCase())) continue;
    out.push(s);
    if (out.length >= MAX_TITLES) break;
  }
  return out;
}

/**
 * Queries in priority order: absolute episode ("Show 05" / "Show 1080"), SxxEyy, then a
 * batch query; movies by title. Absolute numbers are 2-digit padded like fansub names.
 */
export function buildNyaaQueries(meta: MediaMeta, req: MediaRequest): string[] {
  const titles = searchTitles(meta);
  const queries: string[] = [];
  if (req.type === "movie" || req.season === null || req.episode === null) {
    queries.push(...titles);
  } else {
    const s = req.season;
    const e = req.episode;
    const abs = meta.absoluteEpisode ?? (s === 1 ? e : null);
    titles.forEach((t, i) => {
      if (abs !== null) queries.push(`${t} ${pad2(abs)}`);
      queries.push(`${t} S${pad2(s)}E${pad2(e)}`);
      if (i === 0) queries.push(`${t} batch`);
    });
  }
  return [...new Set(queries)];
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeXml(s: string): string {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/.exec(s);
  if (cdata) return cdata[1] ?? "";
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ent: string) => {
    if (ent[0] === "#") {
      const code =
        ent[1] === "x" || ent[1] === "X" ? parseInt(ent.slice(2), 16) : Number(ent.slice(1));
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : whole;
    }
    return ENTITIES[ent.toLowerCase()] ?? whole;
  });
}

function tag(item: string, name: string): string | null {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(item);
  return m ? decodeXml(m[1] ?? "").trim() : null;
}

const UNITS: Record<string, number> = {
  b: 1,
  bytes: 1,
  kib: 1024,
  mib: 1024 ** 2,
  gib: 1024 ** 3,
  tib: 1024 ** 4,
  kb: 1000,
  mb: 1000 ** 2,
  gb: 1000 ** 3,
  tb: 1000 ** 4,
};

/** "1.4 GiB" → bytes */
export function parseNyaaSize(s: string | null): number | null {
  const m = /^([\d.]+)\s*([a-z]+)$/i.exec(s?.trim() ?? "");
  const unit = m ? UNITS[(m[2] ?? "").toLowerCase()] : undefined;
  if (!m || unit === undefined) return null;
  const n = Number(m[1]) * unit;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/** RSS document → results (items without a title or a valid info hash are skipped). */
export function parseNyaaRss(xml: string): SourceResult[] {
  const out: SourceResult[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const item = m[1] ?? "";
    const title = tag(item, "title");
    const infoHash = normalizeInfoHash(tag(item, "nyaa:infoHash"));
    if (!title || !infoHash) continue;
    const seeders = Number(tag(item, "nyaa:seeders"));
    const link = tag(item, "link");
    out.push({
      infoHash,
      title,
      sizeBytes: parseNyaaSize(tag(item, "nyaa:size")),
      seeders: Number.isInteger(seeders) && seeders >= 0 ? seeders : null,
      origin: "Nyaa",
      magnet: null,
      downloadUrl: link && /^https?:\/\//i.test(link) ? link : null,
    });
  }
  return out;
}

/** Registry factory (see registry.ts); no secret. */
export const createNyaaSource: SourceFactory<"nyaa"> = (config, _secret, ctx, spec) => {
  const name = spec.name;
  const base = (config.url ?? NYAA_DEFAULT_URL).trim().replace(/\/+$/, "");
  const categories = config.categories ?? NYAA_DEFAULT_CATEGORIES;
  const filter = String(config.filter ?? 0);
  const timeoutMs = config.timeoutMs ?? SOURCE_TIMEOUT_DEFAULT_MS;

  async function rss(q: string, c: string, signal: AbortSignal): Promise<SourceResult[]> {
    const key = `nyaa:v1:${(await sha256Hex(`${base}|${c}|${filter}|${q}`)).slice(0, 32)}`;
    const cached = await ctx.cache.get<SourceResult[]>(key);
    if (cached) return cached;
    const url = new URL(`${base}/`);
    url.searchParams.set("page", "rss");
    url.searchParams.set("q", q);
    url.searchParams.set("c", c);
    url.searchParams.set("f", filter);
    const xml = await fetchText(url.toString(), {
      fetch: ctx.fetch,
      signal,
      timeoutMs,
      retries: 1,
      label: name,
      headers: { accept: "application/rss+xml, application/xml;q=0.9" },
    });
    const results = parseNyaaRss(xml);
    await ctx.cache.put(key, results, NYAA_CACHE_TTL_S);
    return results;
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      const jobs = buildNyaaQueries(meta, req)
        .flatMap((q) => categories.map((c) => ({ q, c })))
        .slice(0, NYAA_MAX_REQUESTS);
      // ctx.fetch is pool-limited: start everything, the pool queues
      const settled = await Promise.allSettled(jobs.map((j) => rss(j.q, j.c, signal)));
      const ok = settled.filter((s) => s.status === "fulfilled");
      if (ok.length === 0) {
        const failed = settled.find((s) => s.status === "rejected");
        if (failed) throw failed.reason;
        return [];
      }
      return dedupeResults(ok.flatMap((s) => s.value));
    },
  };
};
