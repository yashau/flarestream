/**
 * Rutor (Russian public tracker: films and TV, mostly with Russian audio) through its HTML
 * search: GET {url}/search/<page>/<category>/<mode>/<sort>/<query>, here page 0, category 0
 * (all), mode 100 (all words in the title) and sort 2 (most seeders first); one page holds
 * up to 100 rows. Each result row (<tr class="gai"> / <tr class="tum">) carries the magnet,
 * the title link, an optional comment-count cell, the size ("42.85&nbsp;GB") and the
 * seeders (<span class="green">). Release titles read "Русское / English (year) quality |
 * audio tags"; they are renamed to the English part (or the requested title, when only the
 * Russian title is given) with "RUS" added, so the engine's parser and language filter read
 * them like any other release.
 */
import { RUTOR_DEFAULT_URL, SOURCE_TIMEOUT_DEFAULT_MS } from "@shared/sources.ts";
import type { MediaMeta, MediaRequest, SourceResult } from "../core/types.ts";
import { titleKey } from "../engine/text.ts";
import { fetchText } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { PUBLIC_SOURCE_USER_AGENT, sourceCooldown } from "./cooldown.ts";
import { decodeHtml, htmlText } from "./html.ts";
import { infoHashFromMagnet } from "./infohash.ts";
import { localTitlesFor } from "./local-title.ts";
import type { SourceFactory } from "./registry.ts";
import { readDisplaySize, sizeFields } from "./size.ts";
import { dedupeResults, searchTitle } from "./source-helpers.ts";
import { fulfilledOrThrow } from "./unique.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const RUTOR_CACHE_PREFIX = "rutor:v1:";

/** most searches one request makes */
export const RUTOR_MAX_QUERIES = 3;
/** answers are cached this long */
export const RUTOR_CACHE_TTL_S = 30 * 60;
/** search path after the base URL: page 0, all categories, all words, most seeders first */
const SEARCH_PATH = "/search/0/0/100/2/";
const ORIGIN = "Rutor";
const RU_TAGS = ["ru-RU"];

const CYRILLIC = /\p{Script=Cyrillic}/u;
const LATIN = /\p{Script=Latin}/u;
const pad2 = (n: number) => String(n).padStart(2, "0");

/** Russian titles for the query: TMDB's Russian translation, else a Cyrillic alias. */
function russianTitles(meta: MediaMeta): string[] {
  const local = localTitlesFor(meta, RU_TAGS);
  return local.length > 0 ? local : meta.aliases.filter((a) => CYRILLIC.test(a));
}

/**
 * Up to RUTOR_MAX_QUERIES searches. Films: Russian title + year, English title + year.
 * Series: Russian title, English title (season packs are named "[S01-05]", so the season
 * alone would miss them), English title + "S02".
 */
export function buildRutorQueries(meta: MediaMeta, req: MediaRequest): string[] {
  const ru = searchTitle(russianTitles(meta)[0] ?? "");
  const en = searchTitle(meta.title);
  const year = meta.year ? ` ${meta.year}` : "";
  const queries =
    req.type === "series"
      ? [ru, en, en && req.season !== null ? `${en} S${pad2(req.season)}` : ""]
      : [ru && `${ru}${year}`, en && `${en}${year}`];
  return [...new Set(queries.filter((q) => q !== ""))].slice(0, RUTOR_MAX_QUERIES);
}

/** a parsed row, before the title is renamed */
export interface RutorRow {
  title: string;
  infoHash: string;
  size: ReturnType<typeof readDisplaySize>;
  seeders: number | null;
}

/** Search page → rows (rows without a title or a readable magnet are skipped). */
export function parseRutorPage(html: string): RutorRow[] {
  const out: RutorRow[] = [];
  for (const m of html.matchAll(/<tr class="(?:gai|tum)">([\s\S]*?)<\/tr>/gi)) {
    const row = m[1] ?? "";
    const magnet = /href="(magnet:\?[^"]+)"/i.exec(row)?.[1];
    const infoHash = infoHashFromMagnet(magnet ? decodeHtml(magnet) : null);
    const rawTitle = /<a href="\/torrent\/\d+[^"]*">([^<]+)<\/a>/i.exec(row)?.[1];
    const title = rawTitle ? htmlText(rawTitle) : "";
    if (!infoHash || !title) continue;
    // the size cell is the one holding just "<number>&nbsp;<unit>" (the comment cell may
    // or may not come before it)
    const size = /<td[^>]*>\s*([\d.,]+)(?:&nbsp;|\s)+([KMGT]?B)\s*<\/td>/i.exec(row);
    const green = /<span class="green">([\s\S]*?)<\/span>/i.exec(row)?.[1];
    const seeders = green ? Number(htmlText(green)) : NaN;
    out.push({
      title,
      infoHash,
      size: size ? readDisplaySize(size[1] ?? "", size[2] ?? "") : null,
      seeders: Number.isInteger(seeders) && seeders >= 0 ? seeders : null,
    });
  }
  return out;
}

/** Russian voice-over tags (D dubbing, P/P1/P2 professional, A author, L lector, VO, ...). */
const RU_AUDIO_CODES = /(?<![\p{L}\d])(?:D|P\d?|A|L\d?|[MDA]?VO|ВО)(?![\p{L}\d])/u;
const RU_AUDIO_WORDS = /(?<![\p{L}\d])(?:дубляж|дублированный|лицензия|rus)(?![\p{L}\d])/iu;
const SUBS_OR_ORIGINAL = /(?<![\p{L}\d])(?:sub|субтитры|original|оригинал)/iu;
/** a subtitle list up to the next "|": "Sub Rus, Eng" */
const SUB_LIST = /(?<![\p{L}\d])(?:sub|субтитры)[^|]*/giu;
/** an English audio track: "Original", "Eng" outside subtitle lists */
const ENG_AUDIO = /(?<![\p{L}\d])(?:eng|original|оригинал)(?![\p{L}\d])/iu;

/** "RUS" unless the tags list only subtitles / the original track; "ENG" for an English track. */
function languageTags(tail: string): string {
  const audio = tail.replace(SUB_LIST, " ");
  const tags: string[] = [];
  const russian = RU_AUDIO_CODES.test(audio) || RU_AUDIO_WORDS.test(audio);
  if (russian || !SUBS_OR_ORIGINAL.test(tail)) tags.push("RUS");
  if (ENG_AUDIO.test(audio)) tags.push("ENG");
  return tags.join(" ");
}

/**
 * "Матрица / The Matrix (1999) BDRip 720p | D, P" → "The Matrix (1999) BDRip 720p | D, P RUS".
 * Without an English part, a Russian title equal to one of `russian` becomes `title`;
 * otherwise the name is kept as it is (the engine then sorts it out).
 */
export function rutorReleaseTitle(raw: string, title: string, russian: readonly string[]): string {
  const name = raw.replace(/\[\s*сезон\s*:?\s*(\d{1,2})\s*\]/giu, (_, s: string) => {
    return `[S${pad2(Number(s))}]`;
  });
  const parts = name.split(/\s+\/\s+/);
  // some uploaders slash off the year too: "Русское / English / 1999-2021 / UHD ..."
  const yearAt = parts.findIndex((p, i) => i > 0 && /^[[(]?(?:19|20)\d{2}(?!\d)/.test(p));
  let titles = parts;
  let tail = "";
  if (yearAt > 0) {
    titles = parts.slice(0, yearAt);
    tail = parts.slice(yearAt).join(" ");
  } else {
    const last = parts.pop() ?? "";
    const split = /^(.*?)\s*([[(].*)$/.exec(last);
    titles = [...parts, split ? (split[1] ?? "") : last];
    tail = split ? (split[2] ?? "") : "";
  }
  const names = titles.map((p) => p.replace(/\[[^\]]*\]/g, " ").trim()).filter((p) => p !== "");
  const tags = languageTags(tail);
  const english = names.findLast((n) => LATIN.test(n) && !CYRILLIC.test(n));
  const keys = new Set(russian.map(titleKey));
  const chosen = english ?? (names.some((n) => keys.has(titleKey(n))) ? title : null);
  if (!chosen) return `${name} ${tags}`.trim();
  return `${chosen} ${tail} ${tags}`.replace(/\s+/g, " ").trim();
}

/** Registry factory (see registry.ts); no secret. */
export const createRutorSource: SourceFactory<"rutor"> = (config, _secret, ctx, spec) => {
  const base = (config.url ?? RUTOR_DEFAULT_URL).trim().replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? SOURCE_TIMEOUT_DEFAULT_MS;
  const cooldown = sourceCooldown(ctx, spec.name, new URL(base).host);

  async function search(q: string, signal: AbortSignal): Promise<RutorRow[]> {
    const key = `${RUTOR_CACHE_PREFIX}${(await sha256Hex(`${base}|${q}`)).slice(0, 32)}`;
    const cached = await ctx.cache.get<RutorRow[]>(key, { results: true });
    if (cached) return cached;
    const html = await cooldown.run(() =>
      fetchText(`${base}${SEARCH_PATH}${encodeURIComponent(q)}`, {
        headers: { "user-agent": PUBLIC_SOURCE_USER_AGENT, accept: "text/html" },
        fetch: ctx.fetch,
        signal,
        timeoutMs,
        // a refusal pauses the site (cooldown.ts); retries would only add to it
        retries: 0,
        label: spec.name,
      }),
    );
    const rows = parseRutorPage(html);
    await ctx.cache.put(key, rows, RUTOR_CACHE_TTL_S);
    return rows;
  }

  return {
    id: spec.id,
    async search(meta, req, signal) {
      const queries = buildRutorQueries(meta, req);
      const settled = await Promise.allSettled(queries.map((q) => search(q, signal)));
      const russian = russianTitles(meta);
      const results: SourceResult[] = fulfilledOrThrow(settled).map((row) => ({
        infoHash: row.infoHash,
        title: rutorReleaseTitle(row.title, meta.title, russian),
        ...sizeFields(row.size),
        seeders: row.seeders,
        origin: ORIGIN,
        magnet: null,
        downloadUrl: null,
      }));
      return dedupeResults(results);
    },
  };
};
