/**
 * Debrid-Link account library: the finished torrents (debrid-library source, library
 * catalog), their files, and listing / removing torrents for the library clean-up.
 * - library: GET /seedbox/list?page=0&perPage=DEBRIDLINK_PAGE (one page), finished only.
 * - files: GET /seedbox/list?ids=<id,id,…> (one request, up to DEBRIDLINK_IDS_MAX ids)
 *   lists every file of those torrents; their ids are what the resolver takes as a hint.
 * - clean-up: GET /seedbox/list pages until pagination.next is -1; DELETE
 *   /seedbox/<id>/remove.
 */
import type { DebridFile } from "../core/types.ts";
import type { LibraryEntry } from "../library/groups.ts";
import {
  DEBRIDLINK_IDS_MAX,
  DEBRIDLINK_PAGE,
  debridLinkCall,
  dlFiles,
  isFinished,
  torrentId,
  type DlTorrent,
} from "./debridlink-api.ts";
import type { AccountTorrent, LibraryAdmin } from "./library-admin.ts";
import { libraryItem, videoFacts, type LibraryItem } from "./library-items.ts";
import type { LibraryFilesDeps, LibraryHttp } from "./module.ts";

/** clean-up: the most pages read */
export const DEBRIDLINK_MAX_PAGES = 5;
/** library catalog: the most torrents whose files one meta request reads */
export const DEBRIDLINK_FILES_PER_REQUEST = 50;

const iso = (created: unknown) =>
  typeof created === "number" && created > 0 ? new Date(created * 1000).toISOString() : null;

export async function fetchDebridLinkLibrary(
  apiKey: string,
  http: LibraryHttp,
): Promise<LibraryItem[]> {
  const { value } = await debridLinkCall<DlTorrent[]>(apiKey, "/seedbox/list", {
    ...http,
    query: { page: "0", perPage: String(DEBRIDLINK_PAGE) },
  });
  return (Array.isArray(value) ? value : [])
    .filter(isFinished)
    .map((t) => {
      const i = libraryItem(t.hashString, t.name, t.totalSize, iso(t.created));
      const id = torrentId(t);
      if (!i) return null;
      // a zip listing says nothing about the videos inside
      const facts = t.isZip === true ? {} : videoFacts(t.files);
      return { ...i, ...facts, ...(id ? { id } : {}) };
    })
    .filter((i): i is LibraryItem => i !== null);
}

/** files of library torrents, by hash (one request for all of them) */
export async function debridLinkLibraryFiles(
  entries: readonly LibraryEntry[],
  deps: LibraryFilesDeps,
): Promise<Map<string, DebridFile[]>> {
  const out = new Map<string, DebridFile[]>();
  const limit = Math.min(DEBRIDLINK_FILES_PER_REQUEST, DEBRIDLINK_IDS_MAX);
  const byId = new Map(
    entries
      .filter((e) => e.item.id)
      .slice(0, limit)
      .map((e) => [e.item.id as string, e.item.hash]),
  );
  if (byId.size === 0) return out;
  const { value } = await debridLinkCall<DlTorrent[]>(deps.apiKey, "/seedbox/list", {
    query: { ids: [...byId.keys()].join(",") },
    timeoutMs: 5000,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.signal ? { signal: deps.signal } : {}),
  });
  for (const t of Array.isArray(value) ? value : []) {
    const hash = byId.get(torrentId(t) ?? "");
    const files = dlFiles(t);
    if (hash && files.length > 0) out.set(hash, files);
  }
  return out;
}

export function debridLinkLibraryAdmin(key: string, opts: { timeoutMs?: number }): LibraryAdmin {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  return {
    async list() {
      const out: AccountTorrent[] = [];
      let page: number | null = 0;
      for (let n = 0; page !== null && n < DEBRIDLINK_MAX_PAGES; n++) {
        const res: { value: DlTorrent[] | undefined; next: number | null } = await debridLinkCall<
          DlTorrent[]
        >(key, "/seedbox/list", {
          query: { page: String(page), perPage: String(DEBRIDLINK_PAGE) },
          timeoutMs,
        });
        for (const t of Array.isArray(res.value) ? res.value : []) {
          const id = torrentId(t);
          if (!id || typeof t.hashString !== "string") continue;
          out.push({
            id,
            hash: t.hashString.toLowerCase(),
            name: typeof t.name === "string" ? t.name : "",
            finished: isFinished(t),
          });
        }
        page = res.next;
      }
      return out;
    },
    async remove(id) {
      await debridLinkCall<unknown>(key, `/seedbox/${encodeURIComponent(id)}/remove`, {
        method: "DELETE",
        timeoutMs,
      });
    },
  };
}
