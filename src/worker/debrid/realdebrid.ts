/**
 * Real-Debrid (https://api.real-debrid.com/rest/1.0, Authorization: Bearer <key>).
 * Behaviour as documented at api.real-debrid.com:
 * - torrents/instantAvailability was withdrawn in Nov 2024. We don't call it:
 *   availability is unknown (null).
 * - errors: JSON {error, error_code}; 8 bad_token, 9 permission_denied, 34 too_many_requests,
 *   35 infringing_file, 36 fair_usage_limit; 401/403 for auth problems.
 * - POST torrents/addMagnet (form magnet) → {id}; GET torrents/info/{id} → {status, progress
 *   0-100, files [{id (1-based), path, bytes, selected}], links []}; POST
 *   torrents/selectFiles/{id} (form files=1,2) → 204. `links[i]` belongs to the i-th
 *   SELECTED file in files order. POST unrestrict/link (form link) → {download, filename}.
 */
import type {
  DebridFile,
  DebridProvider,
  EngineApi,
  PlayTarget,
  ResolveResult,
} from "../core/types.ts";
import { fetchJson } from "../lib/http.ts";
import {
  basename,
  chooseFile,
  DebridError,
  errorResult,
  isInfoHash,
  LinkCache,
  magnetFor,
  toDebridError,
} from "./common.ts";

export const RD_BASE = "https://api.real-debrid.com/rest/1.0";
/** instantAvailability was disabled by Real-Debrid in Nov 2024; flip only if it returns. */
export const RD_INSTANT_AVAILABILITY = false;
const FAILED = new Set(["magnet_error", "error", "virus", "dead"]);
const CONVERTING = new Set(["magnet_conversion", "queued"]);

const RD_ERRORS: Record<number, string> = {
  8: "bad or expired API token",
  9: "permission denied (premium required?)",
  21: "too many active downloads",
  22: "IP address not allowed",
  23: "traffic exhausted",
  34: "too many requests",
  35: "file blocked by Real-Debrid (infringing_file)",
  36: "fair usage limit reached",
  37: "endpoint disabled",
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

function detail(body: unknown): string | null {
  if (!body || typeof body !== "object") return typeof body === "string" ? body : null;
  const b = body as { error?: string; error_code?: number };
  if (typeof b.error_code === "number" && RD_ERRORS[b.error_code])
    return RD_ERRORS[b.error_code] as string;
  return typeof b.error === "string" ? b.error : null;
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
  const links = new LinkCache("realdebrid", key, deps.cache);
  const pollInterval = deps.pollIntervalMs ?? 1000;
  const pollTimeout = deps.pollTimeoutMs ?? 4000;

  async function call<T>(
    path: string,
    init: { method?: string; form?: Record<string, string> } = {},
  ): Promise<T> {
    try {
      return await fetchJson<T>(RD_BASE + path, {
        method: init.method ?? "GET",
        headers: { authorization: `Bearer ${key}` },
        body: init.form ? new URLSearchParams(init.form) : undefined,
        label: "Real-Debrid",
        secrets: [key],
        timeoutMs: deps.timeoutMs ?? 10_000,
      });
    } catch (err) {
      throw toDebridError("realdebrid", err, key, detail);
    }
  }

  const info = (id: string) => call<RdInfo>(`/torrents/info/${encodeURIComponent(id)}`);

  async function poll(id: string, done: (i: RdInfo) => boolean): Promise<RdInfo> {
    let current = await info(id);
    const deadline = Date.now() + pollTimeout;
    while (
      !done(current) &&
      !FAILED.has(current.status ?? "") &&
      Date.now() + pollInterval <= deadline
    ) {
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

  async function addMagnet(target: PlayTarget): Promise<string> {
    const added = await call<{ id?: string }>("/torrents/addMagnet", {
      method: "POST",
      form: { magnet: magnetFor(target.infoHash, target.title) },
    });
    if (!added?.id) throw new DebridError("Real-Debrid did not accept the magnet", "provider");
    return added.id;
  }

  /** Link for `file` in a downloaded torrent, or null if that file isn't selected. */
  function linkFor(i: RdInfo, file: DebridFile): string | null {
    const selected = (i.files ?? []).filter((f) => f.selected === 1);
    const idx = selected.findIndex((f) => String(f.id) === file.id);
    return idx >= 0 ? (i.links?.[idx] ?? null) : null;
  }

  function notReady(i: RdInfo): ResolveResult {
    if (FAILED.has(i.status ?? "")) {
      return {
        status: "error",
        message: `Real-Debrid could not download this torrent (${i.status})`,
      };
    }
    return { status: "downloading", progress: typeof i.progress === "number" ? i.progress : null };
  }

  async function finish(i: RdInfo, file: DebridFile, target: PlayTarget): Promise<ResolveResult> {
    const link = linkFor(i, file);
    if (!link) return { status: "error", message: "Real-Debrid has no link for the selected file" };
    const un = await call<{ download?: string; filename?: string }>("/unrestrict/link", {
      method: "POST",
      form: { link },
    });
    if (!un?.download) return { status: "error", message: "Real-Debrid returned no download link" };
    const filename = un.filename ?? basename(file.name);
    await links.put(target, { url: un.download, filename });
    return { status: "ok", url: un.download, filename };
  }

  async function resolveUncached(target: PlayTarget): Promise<ResolveResult> {
    const hash = target.infoHash.toLowerCase();
    const list = await call<{ id: string; hash?: string; status?: string }[] | null>(
      "/torrents?limit=100",
    );
    const existing = (list ?? []).filter((t) => t.hash?.toLowerCase() === hash);
    // Prefer a finished copy, then anything else with this hash.
    existing.sort((a, b) => Number(b.status === "downloaded") - Number(a.status === "downloaded"));

    for (const t of existing) {
      const i = await info(t.id);
      if (FAILED.has(i.status ?? "")) continue;
      const file = chooseFile(toFiles(i), target, deps.selectFile);
      if (!file) return { status: "error", message: "No playable file found in this torrent" };
      if (i.status === "waiting_files_selection") return selectAndWait(i.id, file, target);
      if (i.status === "downloaded") {
        if (linkFor(i, file)) return finish(i, file, target);
        continue; // another episode of this pack was selected: add a fresh copy below
      }
      if ((i.files ?? []).some((f) => f.selected === 1 && String(f.id) === file.id))
        return notReady(i);
    }

    const id = await addMagnet(target);
    const i = await poll(id, (x) => !CONVERTING.has(x.status ?? ""));
    if (i.status !== "waiting_files_selection") {
      if (i.status === "downloaded") {
        const file = chooseFile(toFiles(i), target, deps.selectFile);
        if (file && linkFor(i, file)) return finish(i, file, target);
      }
      return CONVERTING.has(i.status ?? "")
        ? { status: "downloading", progress: null }
        : notReady(i);
    }
    const file = chooseFile(toFiles(i), target, deps.selectFile);
    if (!file) return { status: "error", message: "No playable file found in this torrent" };
    return selectAndWait(id, file, target);
  }

  async function selectAndWait(
    id: string,
    file: DebridFile,
    target: PlayTarget,
  ): Promise<ResolveResult> {
    await call<null>(`/torrents/selectFiles/${encodeURIComponent(id)}`, {
      method: "POST",
      form: { files: file.id },
    });
    const i = await poll(id, (x) => x.status === "downloaded");
    return i.status === "downloaded" ? finish(i, file, target) : notReady(i);
  }

  return {
    id: "realdebrid",

    async checkAvailability(hashes) {
      // No working bulk availability API (see RD_INSTANT_AVAILABILITY).
      return new Map(hashes.map((h) => [h, { cached: null }]));
    },

    async resolve(target) {
      if (!isInfoHash(target.infoHash.toLowerCase()))
        return { status: "error", message: "Invalid info hash" };
      const cached = await links.get(target);
      if (cached) return { status: "ok", url: cached.url, filename: cached.filename };
      try {
        return await resolveUncached(target);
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
