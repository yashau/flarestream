/**
 * Comando (Brazilian Portuguese dubbed films and TV) through its WordPress REST API:
 * GET {url}/wp-json/wp/v2/posts?search=<q>&orderby=relevance&per_page=10&_fields=id,title,content.
 * Each post (one film, or one season) links its torrents as magnets inside content.rendered;
 * the info hashes are hex or base32 and the release name is the magnet's dn (the post title
 * when a magnet has none). WordPress search is fuzzy (any post mentioning the words), so a
 * magnet is kept only when its name matches the requested title and year, or season and
 * episode. Names that use the Portuguese title are renamed to the English one, and
 * Portuguese season words ("2ª Temporada") become "S02", so the engine reads them.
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
import { dedupeResults, searchTitle } from "./source-helpers.ts";
import { fulfilledOrThrow } from "./unique.ts";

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

/** Posts → magnets with a release name (bad hashes skipped, first name per hash kept). */
export function parseComandoPosts(posts: readonly ComandoPost[]): ComandoMagnet[] {
  const out: ComandoMagnet[] = [];
  const seen = new Set<string>();
  for (const post of posts) {
    if (!post || typeof post !== "object") continue;
    const fallback = postName(post.title?.rendered);
    for (const m of (post.content?.rendered ?? "").matchAll(/href=["'](magnet:\?[^"']+)["']/gi)) {
      const magnet = decodeHtml(m[1] ?? "");
      const infoHash = infoHashFromMagnet(magnet);
      if (!infoHash || seen.has(infoHash)) continue;
      const name = magnetName(magnet) || fallback;
      if (!name) continue;
      seen.add(infoHash);
      out.push({ infoHash, name: htmlText(name) });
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

/** Registry factory (see registry.ts); no secret. */
export const createComandoSource: SourceFactory<"comando"> = (config, _secret, ctx, spec) => {
  const base = (config.url ?? COMANDO_DEFAULT_URL).trim().replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? SOURCE_TIMEOUT_DEFAULT_MS;
  const cooldown = sourceCooldown(ctx, spec.name, new URL(base).host);

  async function search(q: string, signal: AbortSignal): Promise<ComandoMagnet[]> {
    const key = `comando:v1:${(await sha256Hex(`${base}|${q}`)).slice(0, 32)}`;
    const cached = await ctx.cache.get<ComandoMagnet[]>(key);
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
    if (posts !== null && !Array.isArray(posts)) throw new Error(`${spec.name}: odd answer`);
    const magnets = parseComandoPosts(posts ?? []);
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
        const title = comandoReleaseTitle(m.name, meta, req, portuguese);
        if (!title) continue;
        results.push({
          infoHash: m.infoHash,
          title,
          sizeBytes: null,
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
