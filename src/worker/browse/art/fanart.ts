/**
 * fanart.tv artwork (FANART_API_KEY): GET webservice.fanart.tv/v3/movies/{tmdb or imdb id}
 * and /v3/tv/{tvdb id}, ?api_key=…. One call returns every image kind, each a list of
 * { url, lang, likes }. Stored slimmed, keyed by id only (every language picks from the same
 * lists), 7 days; "no art" (404) for a day.
 */
import { fetchJson, HttpError } from "../../lib/http.ts";
import { cachedLookup, LOOKUP_TIMEOUT_MS } from "../enrich.ts";
import type { BrowseCtx } from "../types.ts";
import type { ArtImage } from "./pick.ts";

export const FANART_BASE = "https://webservice.fanart.tv/v3";
export const FANART_TTL_S = 7 * 86_400;
export const FANART_MISS_TTL_S = 86_400;
export const FANART_CACHE_PREFIX = "browse:fanart:v1:";

export type FanartKind = "movies" | "tv";

export interface FanartArt {
  logo: ArtImage[];
  background: ArtImage[];
  poster: ArtImage[];
  clearArt: ArtImage[];
}

interface RawImage {
  url?: unknown;
  lang?: unknown;
  likes?: unknown;
}
type RawArt = Record<string, unknown>;

/** Image lists per kind, best first: HD logos/clear art before the older SD ones. */
const FIELDS: Record<FanartKind, Record<keyof FanartArt, string[]>> = {
  movies: {
    logo: ["hdmovielogo", "movielogo"],
    background: ["moviebackground"],
    poster: ["movieposter"],
    clearArt: ["hdmovieclearart", "movieart"],
  },
  tv: {
    logo: ["hdtvlogo", "clearlogo"],
    background: ["showbackground"],
    poster: ["tvposter"],
    clearArt: ["hdclearart", "clearart"],
  },
};

function images(raw: RawArt, fields: readonly string[]): ArtImage[] {
  for (const f of fields) {
    const list = raw[f];
    if (!Array.isArray(list)) continue;
    const out = (list as RawImage[]).flatMap((i): ArtImage[] => {
      const url = typeof i.url === "string" ? i.url : "";
      if (!url.startsWith("https://")) return [];
      const likes = Number(i.likes);
      return [
        {
          url,
          lang: typeof i.lang === "string" ? i.lang.toLowerCase() : "",
          rank: Number.isFinite(likes) ? likes : 0,
        },
      ];
    });
    if (out.length > 0) return out;
  }
  return [];
}

export function slimFanart(raw: RawArt | null, kind: FanartKind): FanartArt | null {
  if (!raw || typeof raw !== "object") return null;
  const f = FIELDS[kind];
  const art: FanartArt = {
    logo: images(raw, f.logo),
    background: images(raw, f.background),
    poster: images(raw, f.poster),
    clearArt: images(raw, f.clearArt),
  };
  return Object.values(art).some((l) => l.length > 0) ? art : null;
}

/** The art lists for a title (null: fanart.tv has none). Throws on a failed call. */
export function fanartArt(kind: FanartKind, id: string, key: string, ctx: BrowseCtx) {
  return cachedLookup<FanartArt>(ctx, {
    key: `${FANART_CACHE_PREFIX}${kind}:${id}`,
    ttlSeconds: (v) => (v ? FANART_TTL_S : FANART_MISS_TTL_S),
    async load() {
      try {
        const raw = await fetchJson<RawArt>(
          `${FANART_BASE}/${kind}/${encodeURIComponent(id)}?api_key=${encodeURIComponent(key)}`,
          {
            label: "fanart.tv",
            secrets: [key],
            timeoutMs: LOOKUP_TIMEOUT_MS,
            retries: 0,
            fetch: ctx.fetch,
          },
        );
        return slimFanart(raw, kind);
      } catch (err) {
        if (err instanceof HttpError && err.status === 404) return null;
        throw err;
      }
    },
  });
}
