/**
 * TokyoTosho (anime) through its RSS search: GET {url}/rss.php?terms=<words>&filter=<ids>.
 * `filter` takes comma-separated category ids (1 anime, 11 batch, 7 raws, 10 non-English);
 * the `type` parameter is ignored by the site. Each <item> has the title, the .torrent link
 * and an HTML <description> (CDATA) with the magnet link (base32 or hex hash) and
 * "Size: 45.04MB". The feed has no seeder counts (null).
 */
import {
  SOURCE_TIMEOUT_DEFAULT_MS,
  TOKYOTOSHO_DEFAULT_CATEGORIES,
  TOKYOTOSHO_DEFAULT_URL,
} from "@shared/sources.ts";
import type { MediaMeta, MediaRequest, SourceResult } from "../core/types.ts";
import { fetchText } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { PUBLIC_SOURCE_USER_AGENT, sourceCooldown } from "./cooldown.ts";
import { infoHashFromMagnet } from "./infohash.ts";
import type { SourceFactory } from "./registry.ts";
import { readDisplaySize, sizeFields } from "./size.ts";
import { dedupeResults, latinTitles, pad2 } from "./source-helpers.ts";
import { decodeXml } from "./torznab-xml.ts";
import { fulfilledOrThrow } from "./unique.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const TOKYOTOSHO_CACHE_PREFIX = "tokyotosho:v1:";

/** most RSS requests one search makes */
export const TOKYOTOSHO_MAX_QUERIES = 3;
/** answers are cached this long (the feed itself says ttl 15) */
export const TOKYOTOSHO_CACHE_TTL_S = 15 * 60;
const MAX_TITLES = 2;
const ORIGIN = "TokyoTosho";

function tag(item: string, name: string): string | null {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(item);
  return m ? decodeXml(m[1] ?? "").trim() : null;
}

/** "Show 05" (absolute) and "Show S01E05" for episodes, the bare title otherwise */
export function buildTokyoToshoQueries(meta: MediaMeta, req: MediaRequest): string[] {
  const titles = latinTitles(meta, MAX_TITLES);
  const queries: string[] = [];
  if (req.type === "movie" || req.season === null || req.episode === null) {
    queries.push(...titles);
  } else {
    const abs = meta.absoluteEpisode ?? (req.season === 1 ? req.episode : null);
    titles.forEach((t, i) => {
      if (abs !== null) queries.push(`${t} ${pad2(abs)}`);
      if (i === 0) queries.push(`${t} S${pad2(req.season ?? 0)}E${pad2(req.episode ?? 0)}`);
    });
  }
  return [...new Set(queries)].slice(0, TOKYOTOSHO_MAX_QUERIES);
}

/** RSS document → results (items without a title, or without a hash and a link, skipped). */
export function parseTokyoToshoRss(xml: string): SourceResult[] {
  const out: SourceResult[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const item = m[1] ?? "";
    const title = tag(item, "title")?.replace(/\s+/g, " ");
    const description = tag(item, "description") ?? "";
    const magnet = /href\s*=\s*["'](magnet:\?[^"']+)["']/i.exec(description)?.[1];
    // inside the CDATA the HTML may still escape "&" as "&amp;"
    const infoHash = magnet ? infoHashFromMagnet(decodeXml(magnet)) : null;
    const link = tag(item, "link");
    const downloadUrl = link && /^https?:\/\//i.test(link) ? link : null;
    if (!title || (!infoHash && !downloadUrl)) continue;
    const size = /Size:\s*([\d.,]+)\s*([KMGT]i?B|B|bytes)\b/i.exec(
      description.replace(/&nbsp;| /g, " "),
    );
    out.push({
      infoHash,
      title,
      ...sizeFields(size ? readDisplaySize(size[1] ?? "", size[2] ?? "") : null),
      seeders: null,
      origin: ORIGIN,
      magnet: null,
      downloadUrl,
    });
  }
  return out;
}

/** Registry factory (see registry.ts); no secret. */
export const createTokyoToshoSource: SourceFactory<"tokyotosho"> = (config, _secret, ctx, spec) => {
  const base = (config.url ?? TOKYOTOSHO_DEFAULT_URL).trim().replace(/\/+$/, "");
  const host = new URL(base).host;
  const filter = (config.categories ?? TOKYOTOSHO_DEFAULT_CATEGORIES).join(",");
  const timeoutMs = config.timeoutMs ?? SOURCE_TIMEOUT_DEFAULT_MS;
  const cooldown = sourceCooldown(ctx, spec.name, host);

  async function rss(terms: string, signal: AbortSignal): Promise<SourceResult[]> {
    const key = `${TOKYOTOSHO_CACHE_PREFIX}${(await sha256Hex(`${base}|${filter}|${terms}`)).slice(0, 32)}`;
    const cached = await ctx.cache.get<SourceResult[]>(key, { results: true });
    if (cached) return cached;
    const url = new URL(`${base}/rss.php`);
    url.searchParams.set("terms", terms);
    url.searchParams.set("filter", filter);
    const xml = await cooldown.run(() =>
      fetchText(url.toString(), {
        fetch: ctx.fetch,
        signal,
        timeoutMs,
        retries: 0,
        label: spec.name,
        headers: {
          accept: "application/rss+xml, application/xml;q=0.9",
          "user-agent": PUBLIC_SOURCE_USER_AGENT,
        },
      }),
    );
    if (!/<rss[\s>]/i.test(xml)) throw new Error(`${spec.name}: odd answer from ${host}`);
    const results = parseTokyoToshoRss(xml);
    await ctx.cache.put(key, results, TOKYOTOSHO_CACHE_TTL_S);
    return results;
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      const queries = buildTokyoToshoQueries(meta, req);
      // ctx.fetch is pool-limited: start everything, the pool queues
      const settled = await Promise.allSettled(queries.map((q) => rss(q, signal)));
      return dedupeResults(fulfilledOrThrow(settled));
    },
  };
};
