/**
 * Scheduled, resumable import of the Debrid Media Manager hash lists into D1.
 *
 * Each run does bounded work and picks up where the last one stopped:
 * 1. at most every DMM_REFRESH_MS: one GitHub API call for the repo's head commit; when it
 *    changed, two tree listings (root + lists/) record every list's git blob sha in
 *    dmm_pages. New or changed lists become pending (unchanged rows are not rewritten).
 * 2. pending lists are read from raw.githubusercontent.com at that commit, decoded and
 *    inserted (ON CONFLICT(hash) DO NOTHING) until maxPages or maxBytes is reached.
 * The cursor is the dmm_pages table itself, so a run that dies half-way loses nothing: the
 * list it was on stays pending and its already-inserted hashes are skipped next time.
 *
 * Cost per run is bounded by the options: ~1 raw fetch + ceil(entries / 800) D1 batch calls
 * per list, plus 1-3 GitHub API calls when refreshing. GitHub allows 60 unauthenticated API
 * calls per hour per IP (shared on Workers): pass a token for reliable refreshes.
 */
import type { SqlDatabase } from "../../db/d1-repo.ts";
import { fetchJson, fetchText, HttpError } from "../../lib/http.ts";
import { parsePage } from "./hashlist.ts";
import { DmmStore, type PageRef } from "./store.ts";

export const DMM_REPO = "debridmediamanager/hashlists";
const API = `https://api.github.com/repos/${DMM_REPO}`;
const RAW = `https://raw.githubusercontent.com/${DMM_REPO}`;
/** how often to look for new commits */
export const DMM_REFRESH_MS = 6 * 3600_000;
/**
 * Default per-run budget: lists, and compressed bytes read. Most lists are tiny (median
 * ~2.5 KB) and each costs ~3 subrequests (fetch, insert batch, mark), while 20 MB of
 * large lists costs ~300 D1 batch calls: 150 lists + 20 MB stays under 1000 subrequests
 * and about 3 s of CPU (~150 ms per MB to decode and key).
 */
export const DMM_MAX_PAGES = 150;
export const DMM_MAX_BYTES = 20_000_000;
const LIST_ID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(html|txt)$/;

export interface DmmImportOptions {
  db: SqlDatabase;
  fetch?: typeof fetch;
  now?: () => number;
  /** GitHub token (read-only, public repos) to avoid the shared unauthenticated limit */
  githubToken?: string | null;
  maxPages?: number;
  maxBytes?: number;
  signal?: AbortSignal;
}

export interface DmmImportStats {
  /** head commit after this run (null until the first successful refresh) */
  commit: string | null;
  refreshed: boolean;
  pages: number;
  bytes: number;
  entries: number;
  inserted: number;
  /** lists that could not be decoded (marked done so they aren't retried forever) */
  invalid: number;
  /** lists still pending after this run */
  remaining: number;
  /** why the run stopped early, if it did */
  stopped: string | null;
}

interface TreeEntry {
  path: string;
  type: string;
  sha: string;
}

/** Lists in the repo: lists/<id>.txt replaces the stub <id>.html when present. */
export function listRefs(root: TreeEntry[], lists: TreeEntry[]): PageRef[] {
  const byId = new Map<string, PageRef>();
  for (const e of root) {
    const m = e.type === "blob" ? LIST_ID.exec(e.path) : null;
    if (m?.[2] === "html")
      byId.set(m[1] as string, { id: m[1] as string, path: e.path, sha: e.sha });
  }
  for (const e of lists) {
    const m = e.type === "blob" ? LIST_ID.exec(e.path) : null;
    if (m?.[2] === "txt") {
      byId.set(m[1] as string, { id: m[1] as string, path: `lists/${e.path}`, sha: e.sha });
    }
  }
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

export async function runDmmImport(opts: DmmImportOptions): Promise<DmmImportStats> {
  const store = new DmmStore(opts.db);
  const now = opts.now ?? Date.now;
  const nowSec = () => Math.floor(now() / 1000);
  const token = opts.githubToken?.trim();
  const http = {
    fetch: opts.fetch,
    signal: opts.signal,
    retries: 1,
    timeoutMs: 20_000,
    secrets: token ? [token] : [],
  };
  const apiHeaders: Record<string, string> = {
    "user-agent": "flarestream-hashlist-import",
    "x-github-api-version": "2022-11-28",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
  const stats: DmmImportStats = {
    commit: await store.getState("commit"),
    refreshed: false,
    pages: 0,
    bytes: 0,
    entries: 0,
    inserted: 0,
    invalid: 0,
    remaining: 0,
    stopped: null,
  };

  const checkedAt = Number((await store.getState("checked_at")) ?? 0);
  if (!stats.commit || now() - checkedAt >= DMM_REFRESH_MS) {
    try {
      const head = (
        await fetchText(`${API}/commits/main`, {
          ...http,
          label: "GitHub",
          headers: { ...apiHeaders, accept: "application/vnd.github.sha" },
        })
      ).trim();
      if (!/^[0-9a-f]{40}$/.test(head)) throw new Error("GitHub returned no commit sha");
      if (head !== stats.commit) {
        const tree = async (sha: string) =>
          (
            await fetchJson<{ tree?: TreeEntry[]; truncated?: boolean }>(
              `${API}/git/trees/${sha}`,
              { ...http, label: "GitHub", headers: { ...apiHeaders, accept: "application/json" } },
            )
          )?.tree ?? [];
        const root = await tree(head);
        const listsDir = root.find((e) => e.path === "lists" && e.type === "tree");
        const lists = listsDir ? await tree(listsDir.sha) : [];
        await store.upsertPages(listRefs(root, lists));
        stats.refreshed = true;
      }
      stats.commit = head;
      await store.setState({ commit: head, checked_at: String(now()) });
    } catch (err) {
      // without a known commit there is nothing to read; otherwise keep importing
      if (!stats.commit) {
        stats.stopped = `refresh failed: ${err instanceof Error ? err.message : "error"}`;
        return stats;
      }
    }
  }

  const maxPages = opts.maxPages ?? DMM_MAX_PAGES;
  const maxBytes = opts.maxBytes ?? DMM_MAX_BYTES;
  const pending = await store.pendingPages(maxPages);
  for (const page of pending) {
    if (stats.bytes >= maxBytes) {
      stats.stopped = "byte budget";
      break;
    }
    if (opts.signal?.aborted) {
      stats.stopped = "aborted";
      break;
    }
    let text: string;
    try {
      text = await fetchText(`${RAW}/${stats.commit}/${page.path}`, { ...http, label: "GitHub" });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : null;
      if (status === 404) {
        // removed from the repo since it was listed: nothing to import
        await store.markImported(page, 0, nowSec());
        continue;
      }
      // rate limited or unavailable: stop, the list stays pending
      stats.stopped = `fetch failed${status ? ` (HTTP ${status})` : ""}`;
      break;
    }
    stats.bytes += text.length;
    stats.pages++;
    const parsed = parsePage(text);
    let count = 0;
    if (parsed.kind === "list") {
      count = parsed.entries.length;
      stats.entries += count;
      stats.inserted += await store.insertEntries(parsed.entries, nowSec());
    } else if (parsed.kind === "invalid") {
      stats.invalid++;
    }
    // a stub whose list file is missing has nothing to import either
    await store.markImported(page, count, nowSec());
  }
  if (!stats.stopped && pending.length === maxPages) stats.stopped = "page budget";
  stats.remaining = await store.countPending();
  return stats;
}

/**
 * The scheduled importer: one bounded run, summarised in the log. A run that could not even
 * learn the repo's head commit throws, so the import cron reports it as failed.
 */
export async function importDmm(opts: DmmImportOptions): Promise<void> {
  const s = await runDmmImport(opts);
  if (!s.commit) throw new Error(s.stopped ?? "no commit");
  const stop = s.stopped ? `, stopped: ${s.stopped}` : "";
  console.log(
    `dmm: ${s.pages} lists, ${s.inserted}/${s.entries} new hashes, ${s.remaining} pending${stop}`,
  );
}
