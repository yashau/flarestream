/**
 * TorBox account library: the finished torrents (debrid-library source, library catalog)
 * and listing / removing torrents for the library clean-up.
 * - library: GET /torrents/mylist (with files: TorBox lists them, see videoFacts).
 * - clean-up: GET /torrents/mylist (bypass_cache, files=false; an empty account answers
 *   ITEM_NOT_FOUND); POST /torrents/controltorrent {torrent_id, operation: "delete"}.
 */
import { fetchJson } from "../lib/http.ts";
import { DebridError, toDebridError } from "./common.ts";
import type { LibraryAdmin } from "./library-admin.ts";
import { libraryItem, videoFacts, type LibraryItem } from "./library-items.ts";
import type { LibraryHttp } from "./module.ts";
import { readTorboxError, type Envelope } from "./torbox-api.ts";
import { TORBOX_BASE } from "./torbox.ts";

interface TorboxItem {
  hash?: unknown;
  name?: unknown;
  size?: unknown;
  created_at?: unknown;
  files?: unknown;
  download_finished?: unknown;
  download_present?: unknown;
}

export async function fetchTorboxLibrary(
  apiKey: string,
  opts: LibraryHttp,
): Promise<LibraryItem[]> {
  const body = await fetchJson<{ data?: unknown }>(`${TORBOX_BASE}/torrents/mylist`, {
    ...opts,
    headers: { Authorization: `Bearer ${apiKey}` },
    secrets: [apiKey],
    retries: 1,
    label: "TorBox library",
  });
  const list = Array.isArray(body?.data) ? (body.data as TorboxItem[]) : [];
  return list
    .filter((t) => t.download_finished === true && t.download_present === true)
    .map((t) => {
      const i = libraryItem(t.hash, t.name, t.size, t.created_at);
      return i && { ...i, ...videoFacts(t.files) };
    })
    .filter((i): i is LibraryItem => i !== null);
}

export function torboxLibraryAdmin(key: string, opts: { timeoutMs?: number }): LibraryAdmin {
  async function call<T>(path: string, init: { method?: string; json?: unknown } = {}) {
    let env: Envelope<T> | null;
    try {
      env = await fetchJson<Envelope<T>>(TORBOX_BASE + path, {
        method: init.method ?? "GET",
        headers: {
          authorization: `Bearer ${key}`,
          ...(init.json !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
        label: "TorBox",
        secrets: [key],
        timeoutMs: opts.timeoutMs ?? 15_000,
      });
    } catch (err) {
      throw toDebridError("torbox", err, key, readTorboxError);
    }
    if (!env || env.success === false || (env.error && env.error !== "")) {
      const r = readTorboxError(env);
      throw new DebridError(
        `TorBox error: ${r.text ?? "request failed"}`,
        r.code ?? "provider",
        r.providerCode,
      );
    }
    return env.data as T;
  }

  return {
    async list() {
      let rows: unknown;
      try {
        rows = await call<unknown>("/torrents/mylist?bypass_cache=true&files=false");
      } catch (err) {
        if (err instanceof DebridError && err.providerCode === "ITEM_NOT_FOUND") return [];
        throw err;
      }
      if (!Array.isArray(rows)) return [];
      return rows.flatMap((t: Record<string, unknown>) =>
        typeof t?.id === "number" && typeof t.hash === "string"
          ? [
              {
                id: String(t.id),
                hash: t.hash.toLowerCase(),
                name: typeof t.name === "string" ? t.name : "",
                finished: t.download_finished === true && t.download_present === true,
              },
            ]
          : [],
      );
    },
    async remove(id) {
      await call<null>("/torrents/controltorrent", {
        method: "POST",
        json: { torrent_id: Number(id), operation: "delete" },
      });
    },
  };
}
