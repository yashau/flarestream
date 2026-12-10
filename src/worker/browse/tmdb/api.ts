/**
 * Small typed TMDB GET client shared by the browse providers (catalogs, search, meta).
 * v3 API keys go in the `api_key` query param, v4 read tokens in an Authorization header
 * (the same detection the matching client in meta/tmdb.ts uses). 404 → null; a rejected key
 * → an HttpError that never contains the key.
 */
import { fetchJson, HttpError } from "../../lib/http.ts";
import { detectTmdbAuthMode, TMDB_BASE } from "../../meta/tmdb.ts";

export const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p/";
export const TMDB_TIMEOUT_MS = 6000;

export type TmdbParams = Record<string, string | number | boolean | null | undefined>;

export interface TmdbApi {
  /** GET /3<path>; null on 404. Null/undefined params are left out. */
  get<T>(path: string, params?: TmdbParams): Promise<T | null>;
}

export interface TmdbApiOptions {
  fetch?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  retries?: number;
}

export function createTmdbApi(apiKey: string, opts: TmdbApiOptions = {}): TmdbApi {
  const key = apiKey.trim();
  const mode = detectTmdbAuthMode(key);
  return {
    async get<T>(path: string, params: TmdbParams = {}) {
      const url = new URL(TMDB_BASE + path);
      for (const [k, v] of Object.entries(params)) {
        if (v !== null && v !== undefined) url.searchParams.set(k, String(v));
      }
      const headers: Record<string, string> = { accept: "application/json" };
      if (mode === "v4-bearer") headers.authorization = `Bearer ${key}`;
      else url.searchParams.set("api_key", key);
      try {
        return await fetchJson<T>(url.toString(), {
          headers,
          label: "TMDB",
          secrets: [key],
          timeoutMs: opts.timeoutMs ?? TMDB_TIMEOUT_MS,
          ...(opts.retries !== undefined ? { retries: opts.retries } : {}),
          ...(opts.signal ? { signal: opts.signal } : {}),
          ...(opts.fetch ? { fetch: opts.fetch } : {}),
        });
      } catch (err) {
        if (err instanceof HttpError && err.status === 404) return null;
        if (err instanceof HttpError && err.status === 401) {
          throw new HttpError("TMDB rejected the API key (401)", { kind: "status", status: 401 });
        }
        throw err;
      }
    },
  };
}

/** Full image URL for a TMDB image path ("/abc.jpg"), or undefined when there is none. */
export function tmdbImage(path: string | null | undefined, size: string): string | undefined {
  return path ? `${TMDB_IMAGE_BASE}${size}${path}` : undefined;
}
