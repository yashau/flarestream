/**
 * Keyless IMDb-id metadata source (no API key exists for IMDb):
 * Cinemeta (Stremio's IMDb-based catalogue): GET v3-cinemeta.strem.io/meta/{movie|series}/{tt}.json
 *   → { meta: { name, year: "2008–2013", videos: [{ season, episode|number }] } }
 * The shape was checked against live responses (Dec 2026).
 */
import type { MediaType } from "../core/types.ts";
import { fetchJson, HttpError } from "../lib/http.ts";
import { parseRuntime, parseYear, type MetaFragment } from "./fragment.ts";

/** Swappable IMDb-id lookup (title/year/type, optionally episode counts). */
export interface ImdbProvider {
  readonly id: MetaFragment["source"];
  lookup(imdbId: string, type: MediaType): Promise<MetaFragment | null>;
}

export const CINEMETA_BASE = "https://v3-cinemeta.strem.io";

const IMDB_ID_RE = /^tt\d{1,10}$/;

async function getOrNull<T>(url: string, label: string, timeoutMs: number): Promise<T | null> {
  try {
    return await fetchJson<T>(url, { label, timeoutMs, retries: 1 });
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) return null;
    throw err;
  }
}

interface CinemetaResponse {
  meta?: {
    name?: string;
    year?: string | number;
    releaseInfo?: string;
    /** "148 min" */
    runtime?: string;
    videos?: { season?: number; episode?: number; number?: number }[];
  } | null;
}

export function createCinemetaProvider(opts: { timeoutMs?: number } = {}): ImdbProvider {
  return {
    id: "cinemeta",
    async lookup(imdbId, type) {
      if (!IMDB_ID_RE.test(imdbId)) return null;
      const res = await getOrNull<CinemetaResponse>(
        `${CINEMETA_BASE}/meta/${type}/${imdbId}.json`,
        "Cinemeta",
        opts.timeoutMs ?? 5000,
      );
      const meta = res?.meta;
      const title = meta?.name?.trim();
      if (!meta || !title) return null;
      const fragment: MetaFragment = {
        source: "cinemeta",
        type,
        imdbId,
        tmdbId: null,
        tvdbId: null,
        title,
        aliases: [],
        year: parseYear(meta.year ?? meta.releaseInfo),
      };
      const runtime = parseRuntime(meta.runtime);
      if (runtime !== null) fragment.runtimeMinutes = runtime;
      if (type === "series" && meta.videos?.length) {
        const perSeason = new Map<number, Set<number>>();
        for (const v of meta.videos) {
          const ep = v.episode ?? v.number;
          if (typeof v.season !== "number" || typeof ep !== "number") continue;
          let set = perSeason.get(v.season);
          if (!set) perSeason.set(v.season, (set = new Set()));
          set.add(ep);
        }
        const counts: Record<number, number> = {};
        for (const [season, eps] of perSeason) counts[season] = eps.size;
        if (perSeason.size > 0) fragment.seasonEpisodeCounts = counts;
      }
      return fragment;
    },
  };
}
