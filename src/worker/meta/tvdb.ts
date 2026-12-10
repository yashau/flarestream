/**
 * TheTVDB API v4 (api4.thetvdb.com/v4) — series only.
 * Verified against the official swagger (thetvdb.github.io/v4-api/swagger.yml):
 * - POST /login {apikey, pin?} → data.token (valid ~1 month). We cache it 25 days in KV
 *   and refresh once on a 401.
 * - GET /search/remoteid/{imdbId} → data[] of {series?|movie?|episode?...}; entries come
 *   in no set order, so pick the one carrying `series`.
 * - GET /series/{id}/extended?meta=translations&short=true → name (original language),
 *   year, aliases[{language,name}], translations.nameTranslations[{language,name,isAlias}],
 *   remoteIds[{id,sourceName}], originalLanguage (ISO 639-2, "jpn").
 * - GET /series/{id}/episodes/official?page=N → data.episodes[{seasonNumber, number,
 *   absoluteNumber, aired}], links.next (null on the last page).
 */
import type { MediaRequest } from "../core/types.ts";
import { fetchJson, HttpError } from "../lib/http.ts";
import { createKvCache, sha256Hex } from "../lib/kv-cache.ts";
import { iso6391 } from "../engine/languages.ts";
import { parseRuntime, parseYear, uniqueTitles, type MetaFragment } from "./fragment.ts";

export const TVDB_BASE = "https://api4.thetvdb.com/v4";
export const TVDB_TOKEN_TTL_SECONDS = 25 * 24 * 3600;
/** safety cap on episode pages (500 episodes per page) */
const MAX_EPISODE_PAGES = 10;
const ENGLISH = "eng";

export interface TvdbProvider {
  /** series only; returns null for movies or when TVDB doesn't know the title */
  lookup(
    req: MediaRequest,
    hints: { imdbId: string | null; tvdbId: number | null },
  ): Promise<MetaFragment | null>;
}

interface TvdbEnvelope<T> {
  data?: T;
  links?: { next?: string | null } | null;
}

interface TvdbExtended {
  id: number;
  name?: string;
  year?: string;
  firstAired?: string;
  aliases?: { language?: string; name?: string }[];
  translations?: { nameTranslations?: { language?: string; name?: string; isAlias?: boolean }[] };
  remoteIds?: { id?: string; sourceName?: string }[];
  /** ISO 639-2 code of the original language ("jpn") */
  originalLanguage?: string;
  /** typical episode length, minutes */
  averageRuntime?: number | null;
}

interface TvdbEpisode {
  seasonNumber?: number;
  number?: number;
  absoluteNumber?: number | null;
  /** first air date, "2008-01-20" (null or absent when not scheduled) */
  aired?: string | null;
}

/** "season:episode" → air date (YYYY-MM-DD), for episodes TVDB has a date for. */
export function airDateMap(eps: readonly TvdbEpisode[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const ep of eps) {
    const day = /^(\d{4}-\d{2}-\d{2})/.exec(ep.aired?.trim() ?? "")?.[1];
    if (typeof ep.seasonNumber !== "number" || typeof ep.number !== "number" || !day) continue;
    out[`${ep.seasonNumber}:${ep.number}`] ??= day;
  }
  return out;
}

/** Process-local token cache (per isolate), backed by KV across isolates. */
const memoryTokens = new Map<string, string>();

/** Drops isolate-local tokens (tests; KV remains the source of truth). */
export function clearTvdbTokenMemory(): void {
  memoryTokens.clear();
}

export function createTvdbProvider(cfg: {
  apiKey: string;
  pin?: string;
  cache?: KVNamespace;
  timeoutMs?: number;
}): TvdbProvider {
  const apiKey = cfg.apiKey.trim();
  const pin = cfg.pin?.trim() || undefined;
  const kv = createKvCache(cfg.cache, "tvdb:");
  const secrets = [apiKey, ...(pin ? [pin] : [])];
  const timeoutMs = cfg.timeoutMs ?? 6000;
  let tokenKeyPromise: Promise<string> | null = null;
  const tokenKey = () =>
    (tokenKeyPromise ??= sha256Hex(`tvdb:${apiKey}`).then((h) => `token:${h.slice(0, 32)}`));

  async function login(): Promise<string> {
    try {
      const res = await fetchJson<TvdbEnvelope<{ token?: string }>>(`${TVDB_BASE}/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(pin ? { apikey: apiKey, pin } : { apikey: apiKey }),
        label: "TVDB login",
        secrets,
        timeoutMs,
        retries: 1,
      });
      const token = res?.data?.token;
      if (!token) throw new HttpError("TVDB login returned no token", { kind: "parse" });
      return token;
    } catch (err) {
      if (err instanceof HttpError && err.status === 401) {
        throw new HttpError("TVDB rejected the API key/PIN (401)", { kind: "status", status: 401 });
      }
      throw err;
    }
  }

  async function getToken(fresh: boolean): Promise<string> {
    const key = await tokenKey();
    if (!fresh) {
      const mem = memoryTokens.get(key);
      if (mem) return mem;
      const stored = await kv.get<string>(key);
      if (stored) {
        memoryTokens.set(key, stored);
        return stored;
      }
    }
    const token = await login();
    memoryTokens.set(key, token);
    await kv.put(key, token, TVDB_TOKEN_TTL_SECONDS);
    return token;
  }

  async function get<T>(path: string): Promise<TvdbEnvelope<T> | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await getToken(attempt > 0);
      try {
        return await fetchJson<TvdbEnvelope<T>>(TVDB_BASE + path, {
          headers: { authorization: `Bearer ${token}` },
          label: "TVDB",
          secrets: [...secrets, token],
          timeoutMs,
        });
      } catch (err) {
        if (err instanceof HttpError && err.status === 404) return null;
        if (err instanceof HttpError && err.status === 401 && attempt === 0) {
          const key = await tokenKey();
          memoryTokens.delete(key);
          await kv.delete(key);
          continue;
        }
        throw err;
      }
    }
    return null;
  }

  async function findSeriesId(imdbId: string): Promise<number | null> {
    const res = await get<{ series?: { id?: number } }[]>(
      `/search/remoteid/${encodeURIComponent(imdbId)}`,
    );
    const hit = res?.data?.find((entry) => typeof entry?.series?.id === "number");
    return hit?.series?.id ?? null;
  }

  async function episodes(id: number): Promise<TvdbEpisode[]> {
    const all: TvdbEpisode[] = [];
    for (let page = 0; page < MAX_EPISODE_PAGES; page++) {
      const res = await get<{ episodes?: TvdbEpisode[] }>(
        `/series/${id}/episodes/official?page=${page}`,
      );
      all.push(...(res?.data?.episodes ?? []));
      if (!res?.links?.next) break;
    }
    return all;
  }

  return {
    async lookup(req, hints) {
      if (req.type !== "series") return null;
      const id = hints.tvdbId ?? (hints.imdbId ? await findSeriesId(hints.imdbId) : null);
      if (!id) return null;
      const ext = await get<TvdbExtended>(`/series/${id}/extended?meta=translations&short=true`);
      if (!ext?.data) return null;
      const eps = await episodes(id);
      return extendedToFragment(ext.data, eps);
    },
  };
}

export function extendedToFragment(d: TvdbExtended, eps: TvdbEpisode[]): MetaFragment | null {
  const translations = d.translations?.nameTranslations ?? [];
  const englishName = translations.find(
    (t) => t.language === ENGLISH && !t.isAlias && t.name,
  )?.name;
  const title = (englishName ?? d.name)?.trim();
  if (!title) return null;
  const englishAliases = [
    ...(d.aliases ?? [])
      .filter((a) => a.language === ENGLISH && a.name)
      .map((a) => a.name as string),
    ...translations
      .filter((t) => t.language === ENGLISH && t.isAlias && t.name)
      .map((t) => t.name as string),
  ];
  const imdb = d.remoteIds?.find(
    (r) => r.sourceName?.toUpperCase() === "IMDB" && r.id?.startsWith("tt"),
  );
  const fragment: MetaFragment = {
    source: "tvdb",
    type: "series",
    imdbId: imdb?.id ?? null,
    tmdbId: null,
    tvdbId: d.id,
    title,
    aliases: uniqueTitles([...(d.name ? [d.name] : []), ...englishAliases], title),
    year: parseYear(d.year ?? d.firstAired),
  };
  const original = iso6391(d.originalLanguage);
  if (original) fragment.originalLanguage = original;
  const runtime = parseRuntime(d.averageRuntime);
  if (runtime !== null) fragment.runtimeMinutes = runtime;
  const aired = airDateMap(eps);
  if (Object.keys(aired).length > 0) fragment.episodeAirDates = aired;
  const { counts, absolute } = episodeMaps(eps);
  if (Object.keys(counts).length > 0) fragment.seasonEpisodeCounts = counts;
  if (Object.keys(absolute).length > 0) fragment.absoluteByEpisode = absolute;
  return fragment;
}

/**
 * Episode counts per season (specials included) and an absolute-number map for regular
 * seasons. TVDB's `absoluteNumber` wins; when missing, the running position over
 * seasons >= 1 in aired order is used.
 */
export function episodeMaps(eps: TvdbEpisode[]): {
  counts: Record<number, number>;
  absolute: Record<string, number>;
} {
  const counts: Record<number, number> = {};
  const seen = new Set<string>();
  const regular: { s: number; e: number; abs: number | null }[] = [];
  for (const ep of eps) {
    const s = ep.seasonNumber;
    const e = ep.number;
    if (typeof s !== "number" || typeof e !== "number" || e < 1) continue;
    const key = `${s}:${e}`;
    if (seen.has(key)) continue;
    seen.add(key);
    counts[s] = (counts[s] ?? 0) + 1;
    if (s >= 1)
      regular.push({
        s,
        e,
        abs: ep.absoluteNumber && ep.absoluteNumber > 0 ? ep.absoluteNumber : null,
      });
  }
  regular.sort((a, b) => a.s - b.s || a.e - b.e);
  const absolute: Record<string, number> = {};
  regular.forEach((ep, i) => {
    absolute[`${ep.s}:${ep.e}`] = ep.abs ?? i + 1;
  });
  return { counts, absolute };
}
