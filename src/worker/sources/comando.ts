/**
 * Comando (Brazilian Portuguese dubbed films and TV) through its WordPress REST API:
 * GET {url}/wp-json/wp/v2/posts?search=<q>&orderby=relevance&per_page=10&_fields=id,title,content.
 * Each post (one film, or one season) links its torrents as magnets inside content.rendered;
 * the info hashes are hex or base32 and the release name is the magnet's dn (the post title
 * when a magnet has none). WordPress search is fuzzy (any post mentioning the words), so a
 * magnet is kept only when its name matches the requested title and year, or season and
 * episode. Names that use the Portuguese title are renamed to the English one, and
 * Portuguese season words ("2ª Temporada") become "S02", so the engine reads them.
 * Most posts link their title's IMDb page: a post linking the requested id lends its own
 * (Portuguese) title for that renaming, even when TMDB gave no Portuguese title; a post
 * linking another id is skipped. The size printed just before a magnet ("| 8.36 GB") is
 * read as its size. An answer that is not a list of posts is an error, not zero results.
 */
import { COMANDO_DEFAULT_URL, SOURCE_TIMEOUT_DEFAULT_MS } from "@shared/sources.ts";
import type { MediaMeta, MediaRequest, SourceResult } from "../core/types.ts";
import { matchesRequest } from "../engine/match.ts";
import { parseRelease } from "../engine/title.ts";
import { fetchJson } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { PUBLIC_SOURCE_USER_AGENT, sourceCooldown } from "./cooldown.ts";
import { decodeHtml, htmlText } from "./html.ts";
import { infoHashFromMagnet } from "./infohash.ts";
import { localTitlesFor, retitle } from "./local-title.ts";
import type { SourceFactory } from "./registry.ts";
import { readDisplaySize, sizeFields, type DisplaySize } from "./size.ts";
import { dedupeResults, searchTitle } from "./source-helpers.ts";
import { fulfilledOrThrow } from "./unique.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const COMANDO_CACHE_PREFIX = "comando:v2:";

/** most searches one request makes (Portuguese title, English title) */
export const COMANDO_MAX_QUERIES = 2;
/** posts read per search (WordPress ranks title matches first) */
export const COMANDO_PER_PAGE = 10;
/** answers are cached this long */
export const COMANDO_CACHE_TTL_S = 30 * 60;
const ORIGIN = "Comando";
const PT_TAGS = ["pt-BR"];

export interface ComandoPost {
  id?: number;
  title?: { rendered?: string } | null;
  content?: { rendered?: string } | null;
}

/** one magnet of a post, before matching */
export interface ComandoMagnet {
  infoHash: string;
  name: string;
  /** the size written just before the magnet ("(MKV) | 8.36 GB"), when there is one */
  size?: DisplaySize | null;
  /** IMDb ids the post links to (most posts link their title's page) */
  imdbIds?: string[];
  /** the post's own title, without the release words ("Um Sonho de Liberdade") */
  postTitle?: string;
}

/** Portuguese titles first (they name most posts), then the English title. */
export function buildComandoQueries(meta: MediaMeta): string[] {
  const titles = [...localTitlesFor(meta, PT_TAGS), meta.title].map(searchTitle);
  return [...new Set(titles.filter((t) => t !== ""))].slice(0, COMANDO_MAX_QUERIES);
}

/** "Matrix Torrent (1999) Dual Áudio – Download" → "Matrix (1999) Dual Áudio" */
function postName(rendered: string | undefined): string {
  return htmlText(rendered ?? "")
    .replace(/\s+torrent\b/gi, "")
    .replace(/\s*[–-]\s*download\b.*$/i, "")
    .trim();
}

function magnetName(magnet: string): string {
  const dn = /[?&]dn=([^&]*)/i.exec(magnet)?.[1];
  if (!dn) return "";
  try {
    return decodeURIComponent(dn.replace(/\+/g, " ")).trim();
  } catch {
    return dn.trim();
  }
}

/** "Um Sonho de Liberdade Torrent – BluRay 720p (1994)" → "Um Sonho de Liberdade" */
export function comandoPostTitle(rendered: string | undefined): string {
  const head = htmlText(rendered ?? "").split(
    /\s+torrent\b|\s+[–|(-]\s*|\s+\d{1,2}\s*[ªºo°]\s*temporada/iu,
  )[0];
  return (head ?? "").replace(/[\s:,]+$/, "").trim();
}

/** a size closing the text before a magnet: "… (MKV) | 8.36 GB", "… 5.1 (1.68 GB)" */
const SIZE_BEFORE = /(\d+(?:[.,]\d+)?)\s*([KMGT]i?B)\s*\)?\s*[:|–-]?\s*$/i;

/**
 * Posts → magnets with a release name (bad hashes skipped, first name per hash kept), the
 * size written just before each magnet and the IMDb ids the post links to.
 */
export function parseComandoPosts(posts: readonly ComandoPost[]): ComandoMagnet[] {
  const out: ComandoMagnet[] = [];
  const seen = new Set<string>();
  for (const post of posts) {
    if (!post || typeof post !== "object") continue;
    const html = post.content?.rendered ?? "";
    const fallback = postName(post.title?.rendered);
    const postTitle = comandoPostTitle(post.title?.rendered);
    const imdbIds = [
      ...new Set(
        [...html.matchAll(/imdb\.com\/title\/(tt\d+)/gi)].map((m) => (m[1] ?? "").toLowerCase()),
      ),
    ];
    let textFrom = 0;
    for (const m of html.matchAll(/<a\b[^>]*?href=["'](magnet:\?[^"']+)["'][^>]*>/gi)) {
      const before = htmlText(html.slice(textFrom, m.index));
      const close = html.indexOf("</a>", m.index + m[0].length);
      textFrom = close < 0 ? m.index + m[0].length : close + 4;
      const magnet = decodeHtml(m[1] ?? "");
      const infoHash = infoHashFromMagnet(magnet);
      if (!infoHash || seen.has(infoHash)) continue;
      const name = magnetName(magnet) || fallback;
      if (!name) continue;
      seen.add(infoHash);
      const size = SIZE_BEFORE.exec(before);
      out.push({
        infoHash,
        name: htmlText(name),
        size: size ? readDisplaySize(size[1] ?? "", size[2] ?? "") : null,
        imdbIds,
        postTitle,
      });
    }
  }
  return out;
}

/** ordinal marks: "1ª", "1º", "1a", "1o", "1°" */
const ORD = "\\s*[ªºao°]?";
const SEASON_RANGE = new RegExp(
  `(\\d{1,2})${ORD}\\s*(?:a|à|ao|-)\\s*(\\d{1,2})${ORD}\\s*temporadas?`,
  "giu",
);
const SEASON = new RegExp(`(\\d{1,2})${ORD}\\s*temporada`, "giu");
const pad2 = (n: string) => n.padStart(2, "0");

/** "2ª Temporada" → "S02", "1ª a 5ª Temporada" → "S01-S05"; "Dual" alone gains "PT-BR". */
export function normalizeComandoName(name: string): string {
  let out = name
    .replace(SEASON_RANGE, (_, a: string, b: string) => `S${pad2(a)}-S${pad2(b)}`)
    .replace(SEASON, (_, s: string) => `S${pad2(s)}`);
  if (/(?<![a-z])dual(?![a-z])/i.test(out) && !/dublad|pt-?br|portugu|nacional/i.test(out)) {
    out = `${out} PT-BR`;
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * The name the engine should see when the magnet belongs to the request, else null:
 * as it is when it matches, renamed from a Portuguese title when that one matches.
 */
export function comandoReleaseTitle(
  name: string,
  meta: MediaMeta,
  req: MediaRequest,
  portuguese: readonly string[],
): string | null {
  const normalized = normalizeComandoName(name);
  if (matchesRequest(parseRelease(normalized), meta, req)) return normalized;
  const renamed = retitle(normalized, portuguese, meta.title);
  return renamed && matchesRequest(parseRelease(renamed), meta, req) ? renamed : null;
}

/**
 * comandoReleaseTitle for one magnet, using its post's IMDb link: a post linking another
 * title is skipped; a post linking the requested one lends its own (Portuguese) title, so
 * "Um Sonho de Liberdade 1080p (1994)" is read as the film even without TMDB's translation.
 */
export function comandoMagnetTitle(
  m: ComandoMagnet,
  meta: MediaMeta,
  req: MediaRequest,
  portuguese: readonly string[],
): string | null {
  const imdb = (req.imdbId ?? meta.imdbId)?.toLowerCase();
  const linked = m.imdbIds ?? [];
  if (imdb && linked.length > 0 && !linked.includes(imdb)) return null;
  const sameTitle = imdb !== undefined && linked.includes(imdb) && m.postTitle;
  const titles = sameTitle ? [...portuguese, m.postTitle as string] : portuguese;
  return comandoReleaseTitle(m.name, meta, req, titles);
}

/**
 * The answer must be a list of posts with their HTML. Anything else (an empty body, an
 * object, posts stripped of their content by a security plugin or a proxy) is an error, so
 * a blocked site shows as failing rather than as "no results". An empty list is fine.
 */
export function checkComandoAnswer(answer: unknown, name: string, host: string): ComandoPost[] {
  const odd = (what: string) => new Error(`${name}: ${host} sent ${what}, not WordPress posts`);
  if (answer === null || answer === undefined) throw odd("an empty answer");
  if (!Array.isArray(answer)) throw odd("an unexpected answer");
  const posts = answer as ComandoPost[];
  const withContent = posts.some((p) => typeof p?.content?.rendered === "string");
  if (posts.length > 0 && !withContent) throw odd("posts without content");
  return posts;
}

/** Registry factory (see registry.ts); no secret. */
export const createComandoSource: SourceFactory<"comando"> = (config, _secret, ctx, spec) => {
  const base = (config.url ?? COMANDO_DEFAULT_URL).trim().replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? SOURCE_TIMEOUT_DEFAULT_MS;
  const cooldown = sourceCooldown(ctx, spec.name, new URL(base).host);

  async function search(q: string, signal: AbortSignal): Promise<ComandoMagnet[]> {
    const key = `${COMANDO_CACHE_PREFIX}${(await sha256Hex(`${base}|${q}`)).slice(0, 32)}`;
    const cached = await ctx.cache.get<ComandoMagnet[]>(key, { results: true });
    if (cached) return cached;
    const url = new URL(`${base}/wp-json/wp/v2/posts`);
    url.searchParams.set("search", q);
    url.searchParams.set("orderby", "relevance");
    url.searchParams.set("per_page", String(COMANDO_PER_PAGE));
    url.searchParams.set("_fields", "id,title,content");
    const posts = await cooldown.run(() =>
      fetchJson<ComandoPost[] | null>(url.toString(), {
        headers: { "user-agent": PUBLIC_SOURCE_USER_AGENT },
        fetch: ctx.fetch,
        signal,
        timeoutMs,
        // a refusal pauses the site (cooldown.ts); retries would only add to it
        retries: 0,
        label: spec.name,
      }),
    );
    const magnets = parseComandoPosts(checkComandoAnswer(posts, spec.name, url.host));
    await ctx.cache.put(key, magnets, COMANDO_CACHE_TTL_S);
    return magnets;
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      const queries = buildComandoQueries(meta);
      const settled = await Promise.allSettled(queries.map((q) => search(q, signal)));
      const portuguese = localTitlesFor(meta, PT_TAGS);
      const results: SourceResult[] = [];
      for (const m of fulfilledOrThrow(settled)) {
        const title = comandoMagnetTitle(m, meta, req, portuguese);
        if (!title) continue;
        results.push({
          infoHash: m.infoHash,
          title,
          ...sizeFields(m.size ?? null),
          seeders: null,
          origin: ORIGIN,
          magnet: null,
          downloadUrl: null,
        });
      }
      return dedupeResults(results);
    },
  };
};
