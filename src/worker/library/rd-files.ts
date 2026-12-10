/**
 * File lists of Real-Debrid library torrents, for fslib items (its torrents list carries no
 * files): GET /torrents/info/{id} → files [{id (1-based), path, bytes, selected}]. Only
 * selected files were downloaded and have links, so only those are offered; their ids are
 * what the Real-Debrid resolver takes as a file hint. Remembered per account and torrent in
 * KV (RD_FILES_TTL_S); at most RD_INFO_PER_REQUEST reads per meta/stream request, newest
 * torrents first; the rest stay whole-torrent videos until a later request.
 */
import type { DebridFile, SourceCache } from "../core/types.ts";
import { RD_BASE } from "../debrid/realdebrid.ts";
import { fetchJson, settledWithLimit } from "../lib/http.ts";
import type { LibraryEntry } from "./groups.ts";

export const RD_INFO_PER_REQUEST = 10;
/** a finished torrent's files don't change */
export const RD_FILES_TTL_S = 30 * 86_400;
const RD_INFO_CONCURRENCY = 4;
/** key prefix of the file lists: bump its version when DebridFile changes (cache-shapes.test.ts) */
export const RD_FILES_CACHE_PREFIX = "rdfiles:v1:";

interface RdInfoFile {
  id?: unknown;
  path?: unknown;
  bytes?: unknown;
  selected?: unknown;
}

/** the selected files of a torrents/info answer */
export function selectedFiles(body: unknown): DebridFile[] {
  const files = (body as { files?: unknown })?.files;
  if (!Array.isArray(files)) return [];
  return (files as RdInfoFile[])
    .filter((f) => f.selected === 1 && typeof f.id === "number" && typeof f.path === "string")
    .map((f) => ({
      id: String(f.id),
      name: (f.path as string).replace(/^\/+/, ""),
      sizeBytes: typeof f.bytes === "number" && f.bytes > 0 ? f.bytes : 0,
    }));
}

export async function rdLibraryFiles(
  entries: readonly LibraryEntry[],
  deps: {
    apiKey: string;
    accountHash: string;
    cache: SourceCache;
    fetch?: typeof fetch;
    signal?: AbortSignal;
  },
): Promise<Map<string, DebridFile[]>> {
  const out = new Map<string, DebridFile[]>();
  const keyOf = (hash: string) => `${RD_FILES_CACHE_PREFIX}${deps.accountHash}:${hash}`;
  const withId = entries.filter((e) => e.item.id);
  const known = await Promise.all(
    withId.map((e) => deps.cache.get<DebridFile[]>(keyOf(e.item.hash))),
  );
  const missing: LibraryEntry[] = [];
  withId.forEach((e, i) => {
    const files = known[i];
    if (files) out.set(e.item.hash, files);
    else missing.push(e);
  });
  await settledWithLimit(missing.slice(0, RD_INFO_PER_REQUEST), RD_INFO_CONCURRENCY, async (e) => {
    const body = await fetchJson<unknown>(
      `${RD_BASE}/torrents/info/${encodeURIComponent(e.item.id as string)}`,
      {
        headers: { Authorization: `Bearer ${deps.apiKey}` },
        secrets: [deps.apiKey],
        label: "Real-Debrid",
        timeoutMs: 5000,
        retries: 1,
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
        ...(deps.signal ? { signal: deps.signal } : {}),
      },
    );
    const files = selectedFiles(body);
    if (files.length === 0) return;
    out.set(e.item.hash, files);
    await deps.cache.put(keyOf(e.item.hash), files, RD_FILES_TTL_S);
  });
  return out;
}
