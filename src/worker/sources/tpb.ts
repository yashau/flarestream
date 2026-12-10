/**
 * The Pirate Bay through the JSON API its own site calls: GET {url}/q.php?q=<query>&cat=<cat>.
 * Answer: an array of {id, name, info_hash, seeders, leechers, size, num_files, category,
 * imdb, ...}, numbers as strings. With no match it answers one sentinel row instead:
 * {id: "0", name: "No results returned", info_hash: "000…0"}.
 * The query is the IMDb id first (uploaders tag films and shows with it); when that finds
 * nothing useful, the title with the year (films) or SxxEyy (episodes) is searched.
 */
import { SOURCE_TIMEOUT_DEFAULT_MS, TPB_DEFAULT_URL } from "@shared/sources.ts";
import type { MediaMeta, MediaRequest, SourceResult } from "../core/types.ts";
import { fetchJson } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { normalizeInfoHash } from "./infohash.ts";
import type { SourceFactory } from "./registry.ts";
import { uniqueByHash } from "./unique.ts";

/** "Video" (201 films, 205 TV, 207 HD films, 208 HD TV, 211/212 UHD, ...) */
export const TPB_CATEGORY = 200;
/** answers are cached this long */
export const TPB_CACHE_TTL_S = 15 * 60;
const ORIGIN = "TPB";
const ZERO_HASH = /^0{40}$/;

export interface TpbRow {
  id?: string | number | null;
  name?: string | null;
  info_hash?: string | null;
  seeders?: string | number | null;
  size?: string | number | null;
  category?: string | number | null;
}

const count = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

const pad2 = (n: number) => String(n).padStart(2, "0");

/** the API's "no results" row */
export function isTpbSentinel(row: TpbRow): boolean {
  return (
    ZERO_HASH.test(row.info_hash?.trim() ?? "") ||
    String(row.id ?? "") === "0" ||
    /^no results returned$/i.test(row.name?.trim() ?? "")
  );
}

/** Rows → results: the sentinel, rows outside the video categories and bad hashes dropped. */
export function mapTpbRows(rows: readonly TpbRow[]): SourceResult[] {
  const out: SourceResult[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object" || isTpbSentinel(row)) continue;
    const category = count(row.category);
    if (category !== null && Math.floor(category / 100) !== TPB_CATEGORY / 100) continue;
    const infoHash = normalizeInfoHash(row.info_hash);
    const title = row.name?.replace(/\s+/g, " ").trim();
    if (!infoHash || !title) continue;
    out.push({
      infoHash,
      title,
      sizeBytes: count(row.size) || null,
      seeders: count(row.seeders),
      origin: ORIGIN,
      magnet: null,
      downloadUrl: null,
    });
  }
  return out;
}

/** punctuation the search treats as noise ("Mission: Impossible" → "Mission Impossible") */
function plainTitle(title: string): string {
  return title
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The title query used when the IMDb id finds nothing useful (null without a title). */
export function tpbTitleQuery(meta: MediaMeta, req: MediaRequest): string | null {
  const title = plainTitle(meta.title);
  if (!title) return null;
  if (req.type === "series" && req.season !== null) {
    return req.episode !== null
      ? `${title} S${pad2(req.season)}E${pad2(req.episode)}`
      : `${title} S${pad2(req.season)}`;
  }
  return meta.year ? `${title} ${meta.year}` : title;
}

/**
 * Whether the IMDb-id results are enough: any result for a film; for an episode, one named
 * for that episode or a pack of its season (IMDb tags are per show, not per episode).
 */
export function coversRequest(results: readonly SourceResult[], req: MediaRequest): boolean {
  if (results.length === 0) return false;
  if (req.type !== "series" || req.season === null) return true;
  const s = req.season;
  const e = req.episode;
  return results.some((r) => {
    for (const m of r.title.matchAll(/\bS(\d{1,2})(?:\s*E(\d{1,3}))?(?![\dE])/gi)) {
      if (Number(m[1]) !== s) continue;
      if (m[2] === undefined || e === null || Number(m[2]) === e) return true;
    }
    return new RegExp(`\\bseason\\s*0?${s}\\b`, "i").test(r.title);
  });
}

/** Registry factory (see registry.ts); no secret. */
export const createTpbSource: SourceFactory<"tpb"> = (config, _secret, ctx, spec) => {
  const base = (config.url ?? TPB_DEFAULT_URL).trim().replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? SOURCE_TIMEOUT_DEFAULT_MS;

  async function query(q: string, signal: AbortSignal): Promise<SourceResult[]> {
    const key = `tpb:v1:${(await sha256Hex(`${base}|${TPB_CATEGORY}|${q}`)).slice(0, 32)}`;
    const cached = await ctx.cache.get<SourceResult[]>(key);
    if (cached) return cached;
    const url = new URL(`${base}/q.php`);
    url.searchParams.set("q", q);
    url.searchParams.set("cat", String(TPB_CATEGORY));
    const rows = await fetchJson<TpbRow[] | null>(url.toString(), {
      fetch: ctx.fetch,
      signal,
      timeoutMs,
      retries: 1,
      label: spec.name,
    });
    if (rows !== null && !Array.isArray(rows)) throw new Error("The Pirate Bay sent an odd answer");
    const results = mapTpbRows(rows ?? []);
    await ctx.cache.put(key, results, TPB_CACHE_TTL_S);
    return results;
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      const imdb = (req.imdbId ?? meta.imdbId)?.trim().toLowerCase();
      const byId = imdb && /^tt\d+$/.test(imdb) ? await query(imdb, signal) : [];
      if (coversRequest(byId, req)) return uniqueByHash(byId);
      const text = tpbTitleQuery(meta, req);
      if (!text) return uniqueByHash(byId);
      return uniqueByHash([...byId, ...(await query(text, signal))]);
    },
  };
};
