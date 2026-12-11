/**
 * Debrid library source: what the playing addon's own debrid account already holds
 * (its module's fetchLibrary: TorBox mylist, Real-Debrid torrents), so it plays at once. Only finished downloads are
 * offered. The list is cached briefly (LIBRARY_CACHE_S) per account; items are pre-matched
 * by title here and precisely (season / episode / year) by the engine afterwards.
 */
import type { DebridProviderId } from "@shared/api.ts";
import type { MediaMeta, ResolveErrorCode, SourceCache, SourceResult } from "../core/types.ts";
import { toDebridError } from "../debrid/common.ts";
import type { LibraryItem } from "../debrid/library-items.ts";
import type { LibraryHttp } from "../debrid/module.ts";
import { debridModule } from "../debrid/registry.ts";
import { HttpError } from "../lib/http.ts";
import { sha256Hex } from "../lib/kv-cache.ts";
import { normalizeTitle } from "./merge.ts";
import type { SourceFactory } from "./registry.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const LIBRARY_CACHE_PREFIX = "library:";

export const LIBRARY_CACHE_S = 120;
export const LIBRARY_DEFAULT_TIMEOUT_MS = 6_000;
export const LIBRARY_ORIGIN = "library";

// the listing's shape and helpers live with the provider modules; re-exported for importers
export { SMALL_VIDEO_BYTES, videoFacts, type LibraryItem } from "../debrid/library-items.ts";

const LIBRARY_ACCOUNT_CODES: ReadonlySet<ResolveErrorCode> = new Set(["auth", "subscription"]);

/**
 * The account behind a library read is unusable (key rejected, plan expired): rethrown as a
 * DebridError so the stream list can say so (routes/status.ts). Other failures keep their
 * own error and only cost the library's results.
 */
function accountProblem(provider: DebridProviderId, apiKey: string, err: unknown): unknown {
  if (!(err instanceof HttpError) || err.kind !== "status") return err;
  const classified = toDebridError(provider, err, apiKey, debridModule(provider).readError);
  return LIBRARY_ACCOUNT_CODES.has(classified.code) ? classified : err;
}

export async function fetchLibrary(
  provider: DebridProviderId,
  apiKey: string,
  opts: LibraryHttp,
): Promise<LibraryItem[]> {
  try {
    const read = debridModule(provider).fetchLibrary;
    // a service without a library API simply has nothing to offer here
    return read ? await read(apiKey, opts) : [];
  } catch (err) {
    throw accountProblem(provider, apiKey, err);
  }
}

/** cheap pre-match: the item's name contains the title or an alias (normalised) */
export function titleMatches(name: string, meta: MediaMeta): boolean {
  const n = ` ${normalizeTitle(name)} `;
  return [meta.title, ...meta.aliases]
    .map(normalizeTitle)
    .filter((t) => t.length >= 2)
    .some((t) => n.includes(` ${t} `));
}

/** cache key of an account's listing (by a hash of the key, never the key itself) */
export async function libraryCacheKey(provider: DebridProviderId, apiKey: string): Promise<string> {
  return `${LIBRARY_CACHE_PREFIX}${provider}:${(await sha256Hex(apiKey)).slice(0, 32)}`;
}

/**
 * The account's finished torrents, from the LIBRARY_CACHE_S cache or the provider. The
 * stream source and the library catalog (src/worker/library) share the cache entry.
 */
export async function loadLibrary(
  account: { provider: DebridProviderId; apiKey: string },
  cache: SourceCache,
  opts: LibraryHttp,
): Promise<LibraryItem[]> {
  const key = await libraryCacheKey(account.provider, account.apiKey);
  const cached = await cache.get<LibraryItem[]>(key, { results: true });
  if (cached) return cached;
  const items = await fetchLibrary(account.provider, account.apiKey, opts);
  await cache.put(key, items, LIBRARY_CACHE_S);
  return items;
}

export const createDebridLibrarySource: SourceFactory<"debrid-library"> = (
  config,
  _secret,
  ctx,
  spec,
) => {
  // prepared (search-run.ts), the listing is read while the meta resolves
  let listing: Promise<LibraryItem[]> | null = null;
  const load = (account: { provider: DebridProviderId; apiKey: string }, signal?: AbortSignal) =>
    loadLibrary(account, ctx.cache, {
      fetch: ctx.fetch,
      signal,
      timeoutMs: config.timeoutMs ?? LIBRARY_DEFAULT_TIMEOUT_MS,
    });
  return {
    id: spec.id,
    async prepare(_req, signal) {
      if (!ctx.debrid || listing) return;
      listing = load(ctx.debrid, signal);
      await listing.catch(() => {});
    },
    search: async (meta, _req, signal) => {
      const account = ctx.debrid;
      if (!account) return [];
      return matchLibrary(await (listing ?? load(account, signal)), meta, ctx.libraryHashes);
    },
  };
};

/** the listing's items that may be the title, as results; every hash goes to `libraryHashes` */
function matchLibrary(
  items: LibraryItem[],
  meta: MediaMeta,
  libraryHashes: Set<string> | undefined,
): SourceResult[] {
  // every hash the account holds, for the debrid tier (an indexer result whose library
  // name didn't pass the title pre-match still ranks as in the library)
  for (const i of items) libraryHashes?.add(i.hash);
  return (
    items
      // a torrent with no video file (an ISO, a game) is never a stream
      .filter((i) => i.videos !== 0 && titleMatches(i.name, meta))
      .map((i): SourceResult => ({
        infoHash: i.hash,
        title: i.name,
        sizeBytes: i.size,
        seeders: null,
        origin: LIBRARY_ORIGIN,
        magnet: null,
        downloadUrl: null,
      }))
  );
}
