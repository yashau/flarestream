/**
 * nekoBT (anime) through its JSON search API:
 *   GET {url}/api/v1/torrents/search?query=<words>&media_id=<id>&limit=100&offset=<n>
 * Answer: {error, message?, data: {results: [{title, auto_title, infohash (hex), magnet,
 * private_magnet, filesize (bytes, as a string), seeders, deleted, hidden, media_id, ...}],
 * more, recommended_media: {id ("s462"), tvdbId, imdbId, ...} | null}}. An answer can say
 * {error: true} with HTTP 200.
 *
 * Two passes: the title finds the show nekoBT recognises (recommended_media); that show's
 * own listing is then read with "S02E05" as the query, which nekoBT turns into its episode
 * ids, so the episode's releases and the season's batches come back (TVDB numbering). The
 * show is skipped when its TVDB or IMDb id contradicts the request's.
 */
import { NEKOBT_DEFAULT_URL, SOURCE_TIMEOUT_DEFAULT_MS } from "@shared/sources.ts";
import type { MediaMeta, MediaRequest, SourceResult } from "../core/types.ts";
import { fetchJson } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { PUBLIC_SOURCE_USER_AGENT, sourceCooldown } from "./cooldown.ts";
import { infoHashFromMagnet, normalizeInfoHash } from "./infohash.ts";
import type { SourceFactory } from "./registry.ts";
import { dedupeResults, latinTitles, pad2 } from "./source-helpers.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const NEKOBT_CACHE_PREFIX = "nekobt:v1:";

/** results per page (the API's limit parameter) */
export const NEKOBT_PAGE_SIZE = 100;
/** most pages read of the recognised show (the title pass reads one) */
export const NEKOBT_MAX_PAGES = 2;
/** answers are cached this long */
export const NEKOBT_CACHE_TTL_S = 15 * 60;
const ORIGIN = "nekoBT";

export interface NekoTorrent {
  title?: string | null;
  auto_title?: string | null;
  infohash?: string | null;
  magnet?: string | null;
  filesize?: number | string | null;
  seeders?: number | string | null;
  deleted?: unknown;
  hidden?: unknown;
}

export interface NekoMedia {
  id?: string | null;
  tvdbId?: number | null;
  imdbId?: string | null;
}

interface NekoAnswer {
  error?: unknown;
  data?: {
    results?: NekoTorrent[] | null;
    more?: unknown;
    recommended_media?: NekoMedia | null;
  } | null;
}

export interface NekoPage {
  results: SourceResult[];
  more: boolean;
  /** the show nekoBT recognised in the query */
  media: NekoMedia | null;
}

const count = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/** API rows → results: deleted / hidden rows and rows without a public hash skipped. */
export function mapNekoTorrents(rows: readonly NekoTorrent[]): SourceResult[] {
  const out: SourceResult[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object" || row.deleted === true || row.hidden === true) continue;
    // `private_magnet` carries the viewer's own passkey: never used
    const infoHash = normalizeInfoHash(row.infohash) ?? infoHashFromMagnet(row.magnet);
    const title = (row.title || row.auto_title)?.replace(/\s+/g, " ").trim();
    if (!infoHash || !title) continue;
    out.push({
      infoHash,
      title,
      sizeBytes: count(row.filesize) || null,
      seeders: count(row.seeders),
      origin: ORIGIN,
      magnet: null,
      downloadUrl: null,
    });
  }
  return out;
}

/** "S02E05" for an episode, "S02" for a season, null for films */
export function nekoEpisodeQuery(req: MediaRequest): string | null {
  if (req.type === "movie" || req.season === null) return null;
  return req.episode === null
    ? `S${pad2(req.season)}`
    : `S${pad2(req.season)}E${pad2(req.episode)}`;
}

/** false when the show's TVDB or IMDb id is known on both sides and differs */
export function mediaMatches(media: NekoMedia, meta: MediaMeta, req: MediaRequest): boolean {
  const tvdb = meta.tvdbId ?? req.tvdbId ?? null;
  if (tvdb != null && media.tvdbId != null && Number(media.tvdbId) !== tvdb) return false;
  const imdb = (req.imdbId ?? meta.imdbId)?.toLowerCase() ?? null;
  const theirs = typeof media.imdbId === "string" ? media.imdbId.toLowerCase() : null;
  return !(imdb && theirs && /^tt\d+$/.test(theirs) && theirs !== imdb);
}

/** Registry factory (see registry.ts); no secret. */
export const createNekoBtSource: SourceFactory<"nekobt"> = (config, _secret, ctx, spec) => {
  const base = (config.url ?? NEKOBT_DEFAULT_URL).trim().replace(/\/+$/, "");
  const host = new URL(base).host;
  const timeoutMs = config.timeoutMs ?? SOURCE_TIMEOUT_DEFAULT_MS;
  const cooldown = sourceCooldown(ctx, spec.name, host);

  async function page(
    params: { query: string | null; mediaId: string | null; offset: number },
    signal: AbortSignal,
  ): Promise<NekoPage> {
    const id = `${base}|${params.mediaId ?? ""}|${params.query ?? ""}|${params.offset}`;
    const key = `${NEKOBT_CACHE_PREFIX}${(await sha256Hex(id)).slice(0, 32)}`;
    const cached = await ctx.cache.get<NekoPage>(key, { results: true });
    if (cached) return cached;
    const url = new URL(`${base}/api/v1/torrents/search`);
    if (params.query) url.searchParams.set("query", params.query);
    if (params.mediaId) url.searchParams.set("media_id", params.mediaId);
    url.searchParams.set("limit", String(NEKOBT_PAGE_SIZE));
    url.searchParams.set("offset", String(params.offset));
    const answer = await cooldown.run(() =>
      fetchJson<NekoAnswer | null>(url.toString(), {
        fetch: ctx.fetch,
        signal,
        timeoutMs,
        retries: 0,
        label: spec.name,
        headers: { "user-agent": PUBLIC_SOURCE_USER_AGENT },
      }),
    );
    if (!answer || typeof answer !== "object" || answer.error) {
      throw new Error(`${spec.name}: ${host} answered with an error`);
    }
    const data = answer.data ?? {};
    const media = data.recommended_media ?? null;
    const result: NekoPage = {
      results: mapNekoTorrents(Array.isArray(data.results) ? data.results : []),
      more: data.more === true,
      // only the fields used (the full object carries long descriptions)
      media:
        typeof media?.id === "string" && media.id
          ? { id: media.id, tvdbId: media.tvdbId ?? null, imdbId: media.imdbId ?? null }
          : null,
    };
    await ctx.cache.put(key, result, NEKOBT_CACHE_TTL_S);
    return result;
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      const title = latinTitles(meta, 1)[0];
      if (!title) return [];
      const first = await page({ query: title, mediaId: null, offset: 0 }, signal);
      const byShow: SourceResult[] = [];
      if (first.media?.id && mediaMatches(first.media, meta, req)) {
        const query = nekoEpisodeQuery(req);
        try {
          for (let n = 0; n < NEKOBT_MAX_PAGES; n++) {
            const p = await page(
              { query, mediaId: first.media.id, offset: n * NEKOBT_PAGE_SIZE },
              signal,
            );
            byShow.push(...p.results);
            if (!p.more) break;
          }
        } catch (err) {
          // the title pass already answered: keep it unless it found nothing
          if (first.results.length === 0 && byShow.length === 0) throw err;
        }
      }
      return dedupeResults([...byShow, ...first.results]);
    },
  };
};
