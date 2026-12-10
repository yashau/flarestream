/**
 * Real-Debrid account library: the finished torrents (debrid-library source, library
 * catalog; their files come from library/rd-files.ts) and listing / removing torrents for
 * the library clean-up.
 * - library: GET /torrents?limit=RD_LIBRARY_PAGE (one page), status "downloaded".
 * - clean-up: GET /torrents?page=&limit= (pages until a short one); DELETE
 *   /torrents/delete/{id} (204).
 */
import { fetchJson } from "../lib/http.ts";
import { toDebridError } from "./common.ts";
import type { AccountTorrent, LibraryAdmin } from "./library-admin.ts";
import { libraryItem, type LibraryItem } from "./library-items.ts";
import type { LibraryHttp } from "./module.ts";
import { RD_BASE, readRealDebridError } from "./realdebrid.ts";

/** Real-Debrid returns at most this many torrents per page; the library reads one page */
export const RD_LIBRARY_PAGE = 1000;
/** clean-up: page size and the most pages read */
export const RD_PAGE = 1000;
export const RD_MAX_PAGES = 5;

interface RdItem {
  id?: unknown;
  hash?: unknown;
  filename?: unknown;
  bytes?: unknown;
  added?: unknown;
  status?: unknown;
}

export async function fetchRealDebridLibrary(
  apiKey: string,
  opts: LibraryHttp,
): Promise<LibraryItem[]> {
  const list = await fetchJson<unknown>(`${RD_BASE}/torrents?limit=${RD_LIBRARY_PAGE}`, {
    ...opts,
    headers: { Authorization: `Bearer ${apiKey}` },
    secrets: [apiKey],
    retries: 1,
    label: "Real-Debrid library",
  });
  return (Array.isArray(list) ? (list as RdItem[]) : [])
    .filter((t) => t.status === "downloaded")
    .map((t) => {
      const i = libraryItem(t.hash, t.filename, t.bytes, t.added);
      return i && typeof t.id === "string" && /^\w{1,40}$/.test(t.id) ? { ...i, id: t.id } : i;
    })
    .filter((i): i is LibraryItem => i !== null);
}

export function realDebridLibraryAdmin(key: string, opts: { timeoutMs?: number }): LibraryAdmin {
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
