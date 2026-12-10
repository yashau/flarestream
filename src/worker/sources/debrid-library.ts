/**
 * Debrid library source: what the playing addon's own debrid account already holds
 * (TorBox mylist / Real-Debrid torrents), so it plays at once. Only finished downloads are
 * offered. The list is cached briefly (LIBRARY_CACHE_S) per account; items are pre-matched
 * by title here and precisely (season / episode / year) by the engine afterwards.
 */
import type { DebridProviderId } from "@shared/api.ts";
import type { MediaMeta, ResolveErrorCode, SourceResult } from "../core/types.ts";
import { toDebridError } from "../debrid/common.ts";
import { RD_BASE, readRealDebridError } from "../debrid/realdebrid.ts";
import { readTorboxError } from "../debrid/torbox-api.ts";
import { TORBOX_BASE } from "../debrid/torbox.ts";
import { fetchJson, HttpError, type HttpOptions } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { normalizeInfoHash } from "./infohash.ts";
import { normalizeTitle } from "./merge.ts";
import type { SourceFactory } from "./registry.ts";

export const LIBRARY_CACHE_S = 120;
export const LIBRARY_DEFAULT_TIMEOUT_MS = 6_000;
/** Real-Debrid returns at most this many torrents per page; we read one page */
export const RD_LIBRARY_PAGE = 1000;
export const LIBRARY_ORIGIN = "library";

export interface LibraryItem {
  hash: string;
  name: string;
  size: number | null;
}

interface TorboxItem {
  hash?: unknown;
  name?: unknown;
  size?: unknown;
  download_finished?: unknown;
  download_present?: unknown;
}

interface RdItem {
  hash?: unknown;
  filename?: unknown;
  bytes?: unknown;
  status?: unknown;
}

const num = (v: unknown) => (typeof v === "number" && v > 0 ? v : null);

function item(hash: unknown, name: unknown, size: unknown): LibraryItem | null {
  const h = normalizeInfoHash(typeof hash === "string" ? hash : null);
  if (!h || typeof name !== "string" || !name.trim()) return null;
  return { hash: h, name: name.trim(), size: num(size) };
}

const LIBRARY_ACCOUNT_CODES: ReadonlySet<ResolveErrorCode> = new Set(["auth", "subscription"]);

/**
 * The account behind a library read is unusable (key rejected, plan expired): rethrown as a
 * DebridError so the stream list can say so (routes/status.ts). Other failures keep their
 * own error and only cost the library's results.
 */
function accountProblem(provider: DebridProviderId, apiKey: string, err: unknown): unknown {
  if (!(err instanceof HttpError) || err.kind !== "status") return err;
  const read = provider === "torbox" ? readTorboxError : readRealDebridError;
  const classified = toDebridError(provider, err, apiKey, read);
  return LIBRARY_ACCOUNT_CODES.has(classified.code) ? classified : err;
}

export async function fetchLibrary(
  provider: DebridProviderId,
  apiKey: string,
  opts: HttpOptions,
): Promise<LibraryItem[]> {
  try {
    return await readLibrary(provider, apiKey, opts);
  } catch (err) {
    throw accountProblem(provider, apiKey, err);
  }
}

async function readLibrary(
  provider: DebridProviderId,
  apiKey: string,
  opts: HttpOptions,
): Promise<LibraryItem[]> {
  const http: HttpOptions = {
    ...opts,
    headers: { Authorization: `Bearer ${apiKey}` },
    secrets: [apiKey],
    retries: 1,
  };
  if (provider === "torbox") {
    const body = await fetchJson<{ data?: unknown }>(`${TORBOX_BASE}/torrents/mylist`, {
      ...http,
      label: "TorBox library",
    });
    const list = Array.isArray(body?.data) ? (body.data as TorboxItem[]) : [];
    return list
      .filter((t) => t.download_finished === true && t.download_present === true)
      .map((t) => item(t.hash, t.name, t.size))
      .filter((i): i is LibraryItem => i !== null);
  }
  const list = await fetchJson<unknown>(`${RD_BASE}/torrents?limit=${RD_LIBRARY_PAGE}`, {
    ...http,
    label: "Real-Debrid library",
  });
  return (Array.isArray(list) ? (list as RdItem[]) : [])
    .filter((t) => t.status === "downloaded")
    .map((t) => item(t.hash, t.filename, t.bytes))
    .filter((i): i is LibraryItem => i !== null);
}

/** cheap pre-match: the item's name contains the title or an alias (normalised) */
export function titleMatches(name: string, meta: MediaMeta): boolean {
  const n = ` ${normalizeTitle(name)} `;
  return [meta.title, ...meta.aliases]
    .map(normalizeTitle)
    .filter((t) => t.length >= 2)
    .some((t) => n.includes(` ${t} `));
}

export const createDebridLibrarySource: SourceFactory<"debrid-library"> = (
  config,
  _secret,
  ctx,
  spec,
) => ({
  id: spec.id,
  async search(meta, _req, signal) {
    const account = ctx.debrid;
    if (!account) return [];
    const key = `library:${account.provider}:${(await sha256Hex(account.apiKey)).slice(0, 32)}`;
    let items = await ctx.cache.get<LibraryItem[]>(key, { results: true });
    if (!items) {
      items = await fetchLibrary(account.provider, account.apiKey, {
        fetch: ctx.fetch,
        signal,
        timeoutMs: config.timeoutMs ?? LIBRARY_DEFAULT_TIMEOUT_MS,
      });
      await ctx.cache.put(key, items, LIBRARY_CACHE_S);
    }
    // every hash the account holds, for the debrid tier (an indexer result whose library
    // name didn't pass the title pre-match still ranks as in the library)
    for (const i of items) ctx.libraryHashes?.add(i.hash);
    return items
      .filter((i) => titleMatches(i.name, meta))
      .map((i): SourceResult => ({
        infoHash: i.hash,
        title: i.name,
        sizeBytes: i.size,
        seeders: null,
        origin: LIBRARY_ORIGIN,
        magnet: null,
        downloadUrl: null,
      }));
  },
});
