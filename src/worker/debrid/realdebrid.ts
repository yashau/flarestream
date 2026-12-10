/**
 * Real-Debrid (https://api.real-debrid.com/rest/1.0, Authorization: Bearer <key>).
 * Behaviour as documented at api.real-debrid.com:
 * - torrents/instantAvailability was withdrawn in Nov 2024. We don't call it:
 *   availability is unknown (null).
 * - 250 requests/min; errors are JSON {error, error_code} (table in RD_ERRORS).
 * - POST torrents/addMagnet (form magnet) → {id}; GET torrents/info/{id} → {status, progress
 *   0-100, files [{id, path, bytes, selected}], links []}. File ids are 1-based: the
 *   torrent's file index + 1 (rdFileIdForIndex). POST torrents/selectFiles/{id}
 *   (form files=1,2) → 204. `links[i]` belongs to the i-th SELECTED file in files order.
 * - statuses: magnet_error, magnet_conversion, waiting_files_selection, queued,
 *   downloading, downloaded, error, virus, compressing, uploading, dead.
 * - PUT torrents/addTorrent (body: the .torrent file) → 201 {id, uri}: used for private
 *   torrents, which can't be fetched from a bare info-hash magnet.
 * - POST unrestrict/link (form link, password, remote) → {download, filename}; it takes
 *   no viewer IP, so the viewer IP only partitions our link cache.
 */
import type {
  DebridFile,
  DebridProvider,
  EngineApi,
  PlayTarget,
  ResolveErrorCode,
  ResolveResult,
} from "../core/types.ts";
import { fetchJson } from "../lib/http.ts";
import {
  basename,
  chooseFile,
  DebridError,
  errorResult,
  failure,
  isInfoHash,
  LinkCache,
  magnetFor,
  toDebridError,
  type ErrorReading,
} from "./common.ts";

export const RD_BASE = "https://api.real-debrid.com/rest/1.0";
/** instantAvailability was disabled by Real-Debrid in Nov 2024; flip only if it returns. */
export const RD_INSTANT_AVAILABILITY = false;
export const RD_LINK_TTL_SECONDS = 3600;
/**
 * RD can't say "cached?" before adding. For cached-only playback we add, select and wait
 * briefly; a cached torrent is "downloaded" at once. If it isn't, the copy we just added
 * is deleted again so it doesn't occupy an active-download slot.
 */
export const RD_REMOVE_UNCACHED_WHEN_CACHED_ONLY = true;

/** RD file id for a 0-based torrent file index (RD ids are 1-based). */
export function rdFileIdForIndex(index: number): string {
  return String(index + 1);
}

const STATUS_FAILURES: Record<string, string> = {
  magnet_error: "Real-Debrid could not read this magnet (magnet_error)",
  error: "Real-Debrid reported an error for this torrent",
  virus: "Real-Debrid flagged this torrent as a virus",
  dead: "This torrent is dead on Real-Debrid (no seeders)",
};
const CONVERTING = new Set(["magnet_conversion", "queued"]);

const RD_ERRORS: Record<number, { text: string; code: ResolveErrorCode }> = {
  7: { text: "unknown resource", code: "provider" },
  8: { text: "bad or expired API token", code: "auth" },
  9: { text: "permission denied (premium required?)", code: "account_limit" },
  21: { text: "too many active downloads", code: "account_limit" },
  22: { text: "IP address not allowed", code: "account_limit" },
  23: { text: "traffic exhausted", code: "account_limit" },
  24: { text: "file unavailable", code: "failed" },
  25: { text: "service unavailable", code: "provider" },
  34: { text: "too many requests", code: "rate_limited" },
  35: { text: "file blocked by Real-Debrid (infringing_file)", code: "blocked" },
  36: { text: "fair usage limit reached", code: "account_limit" },
  37: { text: "endpoint disabled", code: "provider" },
};

interface RdFile {
  id: number;
  path?: string;
  bytes?: number;
  selected?: number;
}

interface RdInfo {
  id: string;
  hash?: string;
  status?: string;
  progress?: number;
  files?: RdFile[];
  links?: string[];
}

function detail(body: unknown): ErrorReading {
  if (!body || typeof body !== "object") {
    return { text: typeof body === "string" ? body : null, providerCode: null };
  }
  const b = body as { error?: string; error_code?: number };
  const known = typeof b.error_code === "number" ? RD_ERRORS[b.error_code] : undefined;
  return {
    text: known?.text ?? (typeof b.error === "string" ? b.error : null),
    providerCode: typeof b.error_code === "number" ? String(b.error_code) : null,
    ...(known ? { code: known.code } : {}),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createRealDebridProvider(
  apiKey: string,
  deps: {
    selectFile: EngineApi["selectFile"];
    cache?: KVNamespace;
    timeoutMs?: number;
    /** bounded wait for a freshly selected (cached) torrent to report "downloaded" */
    pollIntervalMs?: number;
    pollTimeoutMs?: number;
  },
): DebridProvider {
  const key = apiKey.trim();
  const links = new LinkCache("realdebrid", key, deps.cache, RD_LINK_TTL_SECONDS);
  const pollInterval = deps.pollIntervalMs ?? 1000;
  const pollTimeout = deps.pollTimeoutMs ?? 4000;

  async function call<T>(
    path: string,
    init: {
      method?: string;
      form?: Record<string, string>;
      /** raw body (a .torrent file); sent once, never retried */
      file?: Uint8Array<ArrayBuffer>;
    } = {},
  ): Promise<T> {
    try {
      return await fetchJson<T>(RD_BASE + path, {
        method: init.method ?? "GET",
        headers: {
          authorization: `Bearer ${key}`,
          ...(init.file ? { "content-type": "application/x-bittorrent" } : {}),
        },
        body: init.file ?? (init.form ? new URLSearchParams(init.form) : undefined),
        ...(init.file ? { retries: 0 } : {}),
        label: "Real-Debrid",
        secrets: [key],
        timeoutMs: deps.timeoutMs ?? 10_000,
      });
    } catch (err) {
      throw toDebridError("realdebrid", err, key, detail);
    }
  }

  /** torrents/info; a just-added torrent may briefly be an "unknown resource" (code 7). */
  async function info(id: string): Promise<RdInfo> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await call<RdInfo>(`/torrents/info/${encodeURIComponent(id)}`);
      } catch (err) {
        if (!(err instanceof DebridError) || err.providerCode !== "7" || attempt >= 2) throw err;
        await sleep(pollInterval);
      }
    }
  }

  const isFailed = (i: RdInfo) => Object.hasOwn(STATUS_FAILURES, i.status ?? "");

  async function poll(id: string, done: (i: RdInfo) => boolean): Promise<RdInfo> {
    let current = await info(id);
    const deadline = Date.now() + pollTimeout;
    while (!done(current) && !isFailed(current) && Date.now() + pollInterval <= deadline) {
      await sleep(pollInterval);
      current = await info(id);
    }
    return current;
  }

  const toFiles = (i: RdInfo): DebridFile[] =>
    (i.files ?? []).map((f) => ({
      id: String(f.id),
      name: (f.path ?? "").replace(/^\/+/, ""),
      sizeBytes: f.bytes ?? 0,
    }));

  /** Adds the torrent: from its .torrent when we have one (private), else by magnet. */
  async function addTorrent(target: PlayTarget): Promise<string> {
    const added = target.torrentFile
      ? await call<{ id?: string }>("/torrents/addTorrent", {
          method: "PUT",
          file: new Uint8Array(target.torrentFile),
        })
      : await call<{ id?: string }>("/torrents/addMagnet", {
          method: "POST",
          form: { magnet: target.magnet ?? magnetFor(target.infoHash, target.title) },
        });
    if (!added?.id) throw new DebridError("Real-Debrid did not accept the torrent", "provider");
    return added.id;
  }

  async function remove(id: string): Promise<void> {
    try {
      await call<null>(`/torrents/delete/${encodeURIComponent(id)}`, { method: "DELETE" });
    } catch {
      // best effort: the torrent just stays in the account
    }
  }

  /** Link for `file` in a downloaded torrent, or null if that file isn't selected. */
  function linkFor(i: RdInfo, file: DebridFile): string | null {
    const selected = (i.files ?? []).filter((f) => f.selected === 1);
    const idx = selected.findIndex((f) => String(f.id) === file.id);
    return idx >= 0 ? (i.links?.[idx] ?? null) : null;
  }

  function notReady(i: RdInfo): ResolveResult {
    const failed = isFailed(i) ? STATUS_FAILURES[i.status ?? ""] : undefined;
    if (failed) return failure(failed, "failed");
    return { status: "downloading", progress: typeof i.progress === "number" ? i.progress : null };
  }

  async function finish(i: RdInfo, file: DebridFile, target: PlayTarget): Promise<ResolveResult> {
    const link = linkFor(i, file);
    if (!link) return failure("Real-Debrid has no link for the selected file", "provider");
    const un = await call<{ download?: string; filename?: string }>("/unrestrict/link", {
      method: "POST",
      form: { link },
    });
    if (!un?.download) return failure("Real-Debrid returned no download link", "provider");
    const filename = un.filename ?? basename(file.name);
    await links.put(target, { url: un.download, filename });
    return { status: "ok", url: un.download, filename };
  }

  const noFile = () => failure("No playable file found in this torrent", "no_file");

  async function resolveFresh(target: PlayTarget): Promise<ResolveResult> {
    const hash = target.infoHash.toLowerCase();
    const list = await call<{ id: string; hash?: string; status?: string }[] | null>(
      "/torrents?limit=100",
    );
    const existing = (list ?? []).filter((t) => t.hash?.toLowerCase() === hash);
    // Prefer a finished copy, then anything else with this hash.
    existing.sort((a, b) => Number(b.status === "downloaded") - Number(a.status === "downloaded"));

    for (const t of existing) {
      const i = await info(t.id);
      if (isFailed(i)) continue;
      const file = chooseFile(toFiles(i), target, deps.selectFile);
      if (!file) return noFile();
      if (i.status === "waiting_files_selection") return selectAndWait(i.id, file, target, false);
      if (i.status === "downloaded") {
        if (linkFor(i, file)) return finish(i, file, target);
        continue; // another episode of this pack was selected: add a fresh copy below
      }
      if ((i.files ?? []).some((f) => f.selected === 1 && String(f.id) === file.id)) {
        return notReady(i);
      }
    }

    const id = await addTorrent(target);
    const i = await poll(id, (x) => !CONVERTING.has(x.status ?? ""));
    if (i.status !== "waiting_files_selection") {
      if (i.status === "downloaded") {
        const file = chooseFile(toFiles(i), target, deps.selectFile);
        if (file && linkFor(i, file)) return finish(i, file, target);
      }
      return CONVERTING.has(i.status ?? "") ? notCachedYet(id, target, i) : notReady(i);
    }
    const file = chooseFile(toFiles(i), target, deps.selectFile);
    if (!file) return noFile();
    return selectAndWait(id, file, target, true);
  }

  /** A torrent we added isn't downloaded within the wait window. */
  async function notCachedYet(id: string, target: PlayTarget, i: RdInfo): Promise<ResolveResult> {
    const failed = isFailed(i) ? STATUS_FAILURES[i.status ?? ""] : undefined;
    if (failed) return failure(failed, "failed");
    // Private torrents are never deleted automatically: the download keeps running.
    if (!target.allowUncached && !target.private && RD_REMOVE_UNCACHED_WHEN_CACHED_ONLY) {
      await remove(id);
      return failure("Not cached on Real-Debrid", "not_cached");
    }
    return notReady(i);
  }

  async function selectAndWait(
    id: string,
    file: DebridFile,
    target: PlayTarget,
    addedNow: boolean,
  ): Promise<ResolveResult> {
    await call<null>(`/torrents/selectFiles/${encodeURIComponent(id)}`, {
      method: "POST",
      form: { files: file.id },
    });
    const i = await poll(id, (x) => x.status === "downloaded");
    if (i.status === "downloaded") return finish(i, file, target);
    return addedNow ? notCachedYet(id, target, i) : notReady(i);
  }

  return {
    id: "realdebrid",

    async checkAvailability(hashes) {
      // No working bulk availability API (see RD_INSTANT_AVAILABILITY).
      return new Map(hashes.map((h) => [h, { cached: null }]));
    },

    async resolve(target) {
      if (!isInfoHash(target.infoHash.toLowerCase())) {
        return failure("Invalid info hash", "failed");
      }
      const cached = await links.get(target);
      if (cached) return { status: "ok", url: cached.url, filename: cached.filename };
      try {
        return await resolveFresh(target);
      } catch (err) {
        return errorResult(toDebridError("realdebrid", err, key, detail));
      }
    },

    async test() {
      try {
        const user = await call<{ type?: string; expiration?: string | null }>("/user");
        const premium = user?.type === "premium";
        const expires = user?.expiration ? `, expires ${user.expiration.slice(0, 10)}` : "";
        return premium
          ? { ok: true, detail: `premium${expires}` }
          : { ok: false, detail: `${user?.type ?? "unknown"} account (premium required)` };
      } catch (err) {
        return { ok: false, detail: toDebridError("realdebrid", err, key, detail).message };
      }
    },
  };
}
