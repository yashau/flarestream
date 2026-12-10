/**
 * Which Prowlarr indexers are private trackers: GET {url}/api/v1/indexer lists every
 * configured indexer as IndexerResource {id, name, privacy: "public"|"semiPrivate"|"private",
 * ...}. Search results carry `indexerId`, so a private release that came with a magnet or
 * hash (no .torrent downloaded, so no BEP 27 flag to read) is still recognised. The list
 * changes rarely: one call per PRIVATE_INDEXERS_TTL_S, kept in KV.
 */
import type { ProwlarrConfig } from "../core/types.ts";
import { fetchJson } from "../lib/http.ts";
import { createKvCache, sha256Hex } from "../lib/kv-cache.ts";
import { prowlarrBase, prowlarrHeaders, prowlarrSecrets } from "./prowlarr-http.ts";

export const PRIVATE_INDEXERS_TTL_S = 6 * 3600;
export const INDEXER_LIST_TIMEOUT_MS = 3000;
/**
 * Privacy levels treated as private. Semi-private trackers need an account but their
 * torrents are normally not BEP 27 private (DHT works), so they are added by magnet.
 */
export const PRIVATE_PRIVACY_LEVELS: readonly string[] = ["private"];

interface IndexerResource {
  id?: number;
  privacy?: string;
}

export async function privateIndexers(
  cfg: ProwlarrConfig,
  opts: { signal: AbortSignal; cache?: KVNamespace },
): Promise<Set<number>> {
  const base = prowlarrBase(cfg);
  const kv = createKvCache(opts.cache, "prowlarr:private-indexers:v1:");
  // keyed by the Prowlarr URL only (no secrets in keys)
  const key = await sha256Hex(base);
  const memo = await kv.get<number[]>(key);
  if (Array.isArray(memo)) return new Set(memo);
  let list: unknown;
  try {
    list = await fetchJson<unknown>(`${base}/api/v1/indexer`, {
      headers: prowlarrHeaders(cfg),
      signal: opts.signal,
      label: "Prowlarr indexers",
      secrets: prowlarrSecrets(cfg),
      timeoutMs: INDEXER_LIST_TIMEOUT_MS,
      retries: 0,
    });
  } catch {
    // unknown: releases are then only flagged private from their .torrent
    return new Set();
  }
  if (!Array.isArray(list)) return new Set();
  const ids = (list as IndexerResource[])
    .filter(
      (i) => typeof i?.id === "number" && PRIVATE_PRIVACY_LEVELS.includes(String(i.privacy ?? "")),
    )
    .map((i) => i.id as number);
  await kv.put(key, ids, PRIVATE_INDEXERS_TTL_S);
  return new Set(ids);
}
