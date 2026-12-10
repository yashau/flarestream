/**
 * Listing and removing torrents in a debrid account, for the library clean-up
 * (src/worker/library-cleanup.ts). Only ever asked to remove torrents FlareStream added.
 * - TorBox: GET /torrents/mylist (bypass_cache, files=false; an empty account answers
 *   ITEM_NOT_FOUND); POST /torrents/controltorrent {torrent_id, operation: "delete"}.
 * - Real-Debrid: GET /torrents?page=&limit= (pages until a short one); DELETE
 *   /torrents/delete/{id} (204).
 */
import type { DebridProviderId } from "@shared/api.ts";
import { fetchJson } from "../lib/http.ts";
import { DebridError, toDebridError } from "./common.ts";
import { RD_BASE, readRealDebridError } from "./realdebrid.ts";
import { readTorboxError, type Envelope } from "./torbox-api.ts";
import { TORBOX_BASE } from "./torbox.ts";

export interface AccountTorrent {
  /** provider torrent id */
  id: string;
  /** lowercase info hash */
  hash: string;
  name: string;
  /** downloaded and present (a finished torrent holds no download slot) */
  finished: boolean;
}

export interface LibraryAdmin {
  list(): Promise<AccountTorrent[]>;
  remove(id: string): Promise<void>;
}

/** Real-Debrid page size and the most pages read */
export const RD_PAGE = 1000;
export const RD_MAX_PAGES = 5;

interface Opts {
  timeoutMs?: number;
}

function torbox(key: string, opts: Opts): LibraryAdmin {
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

function realDebrid(key: string, opts: Opts): LibraryAdmin {
  async function call<T>(path: string, method = "GET"): Promise<T> {
    try {
      return await fetchJson<T>(RD_BASE + path, {
        method,
        headers: { authorization: `Bearer ${key}` },
        label: "Real-Debrid",
        secrets: [key],
        timeoutMs: opts.timeoutMs ?? 15_000,
      });
    } catch (err) {
      throw toDebridError("realdebrid", err, key, readRealDebridError);
    }
  }

  return {
    async list() {
      const out: AccountTorrent[] = [];
      for (let page = 1; page <= RD_MAX_PAGES; page++) {
        const rows = await call<unknown>(`/torrents?page=${page}&limit=${RD_PAGE}`);
        const list = Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
        for (const t of list) {
          if (typeof t?.id !== "string" || typeof t.hash !== "string") continue;
          out.push({
            id: t.id,
            hash: t.hash.toLowerCase(),
            name: typeof t.filename === "string" ? t.filename : "",
            finished: t.status === "downloaded",
          });
        }
        if (list.length < RD_PAGE) break;
      }
      return out;
    },
    async remove(id) {
      await call<null>(`/torrents/delete/${encodeURIComponent(id)}`, "DELETE");
    },
  };
}

export function createLibraryAdmin(
  provider: DebridProviderId,
  apiKey: string,
  opts: Opts = {},
): LibraryAdmin {
  const key = apiKey.trim();
  return provider === "torbox" ? torbox(key, opts) : realDebrid(key, opts);
}
