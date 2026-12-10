/**
 * TorBox (https://api.torbox.app/v1/api, Authorization: Bearer <key>).
 * API behaviour checked against TorBox's official SDK docs (TorBox-App/torbox-sdk-js
 * docs/TorrentsApi.md) and their rate-limit guide (api-docs.torbox.app/docs/rate-limits):
 * - envelope {success, error, detail, data}; error codes like BAD_TOKEN, AUTH_ERROR.
 * - checkcached: GET is limited to ~100 hashes by URL length; POST takes {hashes:[…]}.
 *   format=object → data keyed by hash; list_files=true adds files [{name, size}] (no ids).
 * - createtorrent: multipart/urlencoded form with `magnet`; returns {torrent_id, hash} or
 *   {queued_id} when queued. Uncached adds are limited to 60/hour.
 * - mylist (?id= for one torrent, bypass_cache=true for fresh state): files [{id, name,
 *   short_name, size}], download_finished + download_present = ready, progress 0..1.
 * - requestdl authenticates ONLY via the `token` query param (+ torrent_id, file_id,
 *   redirect=false → data is the CDN URL). Never log that URL.
 */
import type {
  Availability,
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
  chunk,
  DebridError,
  errorResult,
  isInfoHash,
  LinkCache,
  magnetFor,
  toDebridError,
} from "./common.ts";

export const TORBOX_BASE = "https://api.torbox.app/v1/api";
export const TORBOX_CHECK_BATCH = 100;
const CHECK_CONCURRENCY = 3;
const FAILED_STATES = /^(failed|error|missingfiles)/i;
const PLAN_NAMES: Record<number, string> = { 0: "free", 1: "essential", 2: "pro", 3: "standard" };

interface Envelope<T> {
  success?: boolean;
  error?: string | null;
  detail?: string;
  data?: T;
}

interface CachedItem {
  hash?: string;
  files?: { name?: string; size?: number }[];
}

interface TorboxFile {
  id: number;
  name?: string;
  short_name?: string;
  size?: number;
}

interface TorboxTorrent {
  id: number;
  hash?: string;
  download_state?: string;
  download_finished?: boolean;
  download_present?: boolean;
  progress?: number;
  files?: TorboxFile[];
}

function detail(body: unknown): string | null {
  if (!body || typeof body !== "object") return typeof body === "string" ? body : null;
  const b = body as Envelope<unknown>;
  const parts = [b.error, b.detail].filter((x): x is string => typeof x === "string" && x !== "");
  return parts.length ? parts.join(" - ") : null;
}

export function createTorboxProvider(
  apiKey: string,
  deps: { selectFile: EngineApi["selectFile"]; cache?: KVNamespace; timeoutMs?: number },
): DebridProvider {
  const key = apiKey.trim();
  const links = new LinkCache("torbox", key, deps.cache);

  async function call<T>(
    path: string,
    init: {
      method?: string;
      query?: Record<string, string>;
      json?: unknown;
      form?: Record<string, string>;
      retryUnsafe?: boolean;
    } = {},
  ): Promise<T> {
    const url = new URL(TORBOX_BASE + path);
    for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = { authorization: `Bearer ${key}` };
    let body: BodyInit | undefined;
    if (init.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(init.json);
    } else if (init.form) {
      body = new URLSearchParams(init.form);
    }
    let env: Envelope<T> | null;
    try {
      env = await fetchJson<Envelope<T>>(url.toString(), {
        method: init.method ?? "GET",
        retryUnsafe: init.retryUnsafe,
        headers,
        body,
        label: "TorBox",
        secrets: [key],
        timeoutMs: deps.timeoutMs ?? 10_000,
      });
    } catch (err) {
      throw toDebridError("torbox", err, key, detail);
    }
    if (!env || env.success === false || (env.error && env.error !== "")) {
      const said = detail(env) ?? "request failed";
      const auth = /BAD_TOKEN|AUTH_ERROR|NO_AUTH/.test(env?.error ?? "");
      throw new DebridError(
        `TorBox ${auth ? "rejected the API key" : "error"}: ${said}`,
        auth ? "auth" : "provider",
      );
    }
    return env.data as T;
  }

  async function checkChunk(hashes: string[], out: Map<string, Availability>): Promise<void> {
    let data: Record<string, CachedItem> | CachedItem[] | null;
    try {
      data = await call<Record<string, CachedItem> | CachedItem[] | null>("/torrents/checkcached", {
        method: "POST",
        query: { format: "object", list_files: "true" },
        json: { hashes },
        retryUnsafe: true,
      });
    } catch (err) {
      if (err instanceof DebridError && err.code === "auth") throw err;
      for (const h of hashes) out.set(h, { cached: null });
      return;
    }
    const items = Array.isArray(data)
      ? data
      : Object.entries(data ?? {}).map(([hash, item]) => ({ ...item, hash: item.hash ?? hash }));
    const found = new Map<string, CachedItem>();
    for (const item of items) if (item.hash) found.set(item.hash.toLowerCase(), item);
    for (const h of hashes) {
      const item = found.get(h);
      if (!item) {
        out.set(h, { cached: false });
        continue;
      }
      // checkcached files carry no ids: we use their index (TorBox lists torrent files in
      // the same order with ids 0..n; resolve() re-validates the hint against real ids).
      const files: DebridFile[] = (item.files ?? []).map((f, i) => ({
        id: String(i),
        name: f.name ?? "",
        sizeBytes: f.size ?? 0,
      }));
      out.set(h, { cached: true, files });
    }
  }

  async function findExisting(hash: string): Promise<TorboxTorrent | null> {
    const list = await call<TorboxTorrent[] | null>("/torrents/mylist", {
      query: { bypass_cache: "true" },
    });
    return (list ?? []).find((t) => t.hash?.toLowerCase() === hash) ?? null;
  }

  async function getTorrent(id: number): Promise<TorboxTorrent | null> {
    return call<TorboxTorrent | null>("/torrents/mylist", {
      query: { id: String(id), bypass_cache: "true" },
    });
  }

  async function resolveUncached(target: PlayTarget): Promise<ResolveResult> {
    const hash = target.infoHash.toLowerCase();
    let torrent = await findExisting(hash);
    if (!torrent) {
      const created = await call<{ torrent_id?: number; queued_id?: number }>(
        "/torrents/createtorrent",
        {
          method: "POST",
          form: { magnet: magnetFor(hash, target.title), allow_zip: "false" },
        },
      );
      if (!created?.torrent_id) return { status: "downloading", progress: null };
      torrent = await getTorrent(created.torrent_id);
      if (!torrent) return { status: "downloading", progress: null };
    }
    if (FAILED_STATES.test(torrent.download_state ?? "")) {
      return {
        status: "error",
        message: `TorBox could not download this torrent (${torrent.download_state})`,
      };
    }
    if (!(torrent.download_finished && torrent.download_present)) {
      const p = torrent.progress;
      return {
        status: "downloading",
        progress: typeof p === "number" ? Math.round(p * 1000) / 10 : null,
      };
    }
    const files: DebridFile[] = (torrent.files ?? []).map((f) => ({
      id: String(f.id),
      name: f.name ?? f.short_name ?? "",
      sizeBytes: f.size ?? 0,
    }));
    const file = chooseFile(files, target, deps.selectFile);
    if (!file) return { status: "error", message: "No playable file found in this torrent" };
    const url = await call<string>("/torrents/requestdl", {
      query: { token: key, torrent_id: String(torrent.id), file_id: file.id, redirect: "false" },
    });
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) {
      return { status: "error", message: "TorBox returned no download link" };
    }
    const filename = basename(
      torrent.files?.find((f) => String(f.id) === file.id)?.short_name ?? file.name,
    );
    await links.put(target, { url, filename });
    return { status: "ok", url, filename };
  }

  return {
    id: "torbox",

    async checkAvailability(hashes) {
      const byLower = new Map<string, Availability>();
      const valid = [...new Set(hashes.map((h) => h.toLowerCase()))].filter(isInfoHash);
      const batches = chunk(valid, TORBOX_CHECK_BATCH);
      for (let i = 0; i < batches.length; i += CHECK_CONCURRENCY) {
        await Promise.all(
          batches.slice(i, i + CHECK_CONCURRENCY).map((b) => checkChunk(b, byLower)),
        );
      }
      // keyed by the caller's strings (lowercase hex is the norm)
      const out = new Map<string, Availability>();
      for (const h of hashes) out.set(h, byLower.get(h.toLowerCase()) ?? { cached: null });
      return out;
    },

    async resolve(target) {
      if (!isInfoHash(target.infoHash.toLowerCase()))
        return { status: "error", message: "Invalid info hash" };
      const cached = await links.get(target);
      if (cached) return { status: "ok", url: cached.url, filename: cached.filename };
      try {
        return await resolveUncached(target);
      } catch (err) {
        return errorResult(toDebridError("torbox", err, key, detail));
      }
    },

    async test() {
      try {
        const me = await call<{
          plan?: number;
          premium_expires_at?: string | null;
          is_subscribed?: boolean;
        }>("/user/me");
        const plan = PLAN_NAMES[me?.plan ?? -1] ?? "unknown";
        const expires = me?.premium_expires_at
          ? `, expires ${me.premium_expires_at.slice(0, 10)}`
          : "";
        return { ok: true, detail: `${plan} plan${expires}` };
      } catch (err) {
        return { ok: false, detail: toDebridError("torbox", err, key, detail).message };
      }
    },
  };
}
