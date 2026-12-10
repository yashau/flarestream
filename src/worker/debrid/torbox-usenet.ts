/**
 * TorBox Usenet (TorBox Pro only). Facts from TorBox's OpenAPI spec
 * (https://api.torbox.app/openapi.json, Dec 2026) and its search API:
 * - plan from GET /user/me: 0 Free, 1 Essential, 2 Pro, 3 Standard. Usenet needs Pro.
 * - search: GET https://search-api.torbox.app/usenet/imdb:<tt>?season=&episode=&check_cache=
 *   (free text: /usenet/search/<query>) → {data: {nzbs: [{hash, raw_title, title, size,
 *   nzb, tracker, age, cached?}]}}. search_user_engines=false: only TorBox's own results,
 *   never an indexer the account has configured (those may be paid).
 * - POST /usenet/checkcached {hashes} (format=list, list_files=true) lists only cached items
 *   with their files (ids are TorBox's own file ids).
 * - POST /usenet/createusenetdownload (multipart: link, add_only_if_cached) →
 *   {usenetdownload_id, hash}; with add_only_if_cached an uncached NZB is not added, so a
 *   play never starts a real download (no slot, no budget).
 * - GET /usenet/mylist (id=, bypass_cache) → items {id, hash, download_finished,
 *   download_present, download_state, progress, files:[{id, name, short_name, size}]}.
 * - GET /usenet/requestdl?token&usenet_id&file_id&redirect=false&user_ip → CDN link, signed
 *   with the account token (handed to the player, as for torrents: owner decision).
 */
import type {
  DebridFile,
  EngineApi,
  MediaMeta,
  MediaRequest,
  ResolveResult,
  UsenetPlayTarget,
  UsenetProvider,
  UsenetResult,
} from "../core/types.ts";
import { fetchJson } from "../lib/http.ts";
import { createKvCache } from "../lib/kv-cache.ts";
import {
  accountKeyHash,
  basename,
  chooseFile,
  DebridError,
  errorResult,
  failure,
  LinkCache,
  stripRootFolder,
  toDebridError,
} from "./common.ts";
import { readTorboxError, type Envelope, type TorboxFile } from "./torbox-api.ts";
import { TORBOX_AVAILABILITY_PREFIX, TORBOX_BASE, TORBOX_LINK_TTL_SECONDS } from "./torbox.ts";

export const TORBOX_USENET_SEARCH_BASE = "https://search-api.torbox.app";
/** user/me plan id of TorBox Pro, the only plan with Usenet */
export const TORBOX_PRO_PLAN = 2;
/** how long the plan answer is kept (plans rarely change) */
export const TORBOX_PLAN_TTL_SECONDS = 3600;
/** NZB links we hand to TorBox: only its own search API's */
const NZB_HOST = "search-api.torbox.app";
const USENET_HASH_RE = /^[0-9a-f]{16,64}$/;
const FAILED_STATES = /^(failed|error)/i;
const RACE_CODES = new Set(["DUPLICATE_ITEM", "DIFF_ISSUE"]);

interface SearchNzb {
  hash?: string | null;
  raw_title?: string | null;
  title?: string | null;
  size?: number | string | null;
  nzb?: string | null;
  age?: string | null;
}

interface UsenetItem {
  id: number;
  hash?: string;
  download_state?: string;
  download_finished?: boolean;
  download_present?: boolean;
  progress?: number;
  files?: TorboxFile[] | null;
}

export function isUsenetHash(h: string): boolean {
  return USENET_HASH_RE.test(h);
}

/** An NZB link TorBox's own search returned (https on its search host). */
export function isTorboxNzb(link: string): boolean {
  try {
    const u = new URL(link);
    return u.protocol === "https:" && u.hostname === NZB_HOST;
  } catch {
    return false;
  }
}

export function mapNzb(n: SearchNzb): UsenetResult | null {
  const hash = n.hash?.trim().toLowerCase() ?? "";
  const title = (n.raw_title ?? n.title)?.trim();
  const nzb = n.nzb?.trim() ?? "";
  if (!isUsenetHash(hash) || !title || !isTorboxNzb(nzb)) return null;
  const size = typeof n.size === "string" ? Number(n.size) : n.size;
  return {
    hash,
    title,
    sizeBytes: typeof size === "number" && Number.isFinite(size) && size > 0 ? size : null,
    nzb,
    age: n.age?.trim() || null,
  };
}

/** Search path: by IMDb id when known, else free text ("Title S01E02" / "Title 2024"). */
export function usenetSearchPath(meta: MediaMeta, req: MediaRequest): string | null {
  const q = new URLSearchParams({
    metadata: "false",
    check_cache: "false",
    check_owned: "false",
    search_user_engines: "false",
  });
  const series = req.type === "series" && req.season !== null;
  const imdb = req.imdbId ?? meta.imdbId;
  if (imdb) {
    if (series) {
      q.set("season", String(req.season));
      if (req.episode !== null) q.set("episode", String(req.episode));
    }
    return `/usenet/imdb:${encodeURIComponent(imdb)}?${q.toString()}`;
  }
  const title = meta.title.trim();
  if (!title) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  const text = series
    ? `${title} S${pad(req.season ?? 0)}${req.episode !== null ? `E${pad(req.episode)}` : ""}`
    : `${title}${meta.year ? ` ${meta.year}` : ""}`;
  return `/usenet/search/${encodeURIComponent(text)}?${q.toString()}`;
}

function itemFiles(files: TorboxFile[] | null | undefined): DebridFile[] {
  return (files ?? []).map((f) => ({
    id: String(f.id),
    name: stripRootFolder(f.name ?? f.short_name ?? ""),
    sizeBytes: f.size ?? 0,
  }));
}

export function createTorboxUsenet(
  apiKey: string,
  deps: { selectFile: EngineApi["selectFile"]; cache?: KVNamespace; timeoutMs?: number },
): UsenetProvider {
  const key = apiKey.trim();
  const kv = createKvCache(deps.cache, TORBOX_AVAILABILITY_PREFIX);
  const links = new LinkCache("torbox", key, deps.cache, TORBOX_LINK_TTL_SECONDS);

  async function call<T>(
    url: string,
    init: {
      method?: string;
      query?: Record<string, string>;
      json?: unknown;
      form?: Record<string, string>;
      signal?: AbortSignal;
    } = {},
  ): Promise<T> {
    const u = new URL(url);
    for (const [k, v] of Object.entries(init.query ?? {})) u.searchParams.set(k, v);
    const headers: Record<string, string> = { authorization: `Bearer ${key}` };
    let body: BodyInit | undefined;
    if (init.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(init.json);
    } else if (init.form) {
      const form = new FormData();
      for (const [k, v] of Object.entries(init.form)) form.set(k, v);
      body = form;
    }
    let env: Envelope<T> | null;
    try {
      env = await fetchJson<Envelope<T>>(u.toString(), {
        method: init.method ?? "GET",
        headers,
        body,
        signal: init.signal,
        label: "TorBox",
        secrets: [key],
        timeoutMs: deps.timeoutMs ?? 10_000,
        retries: 1,
      });
    } catch (err) {
      throw toDebridError("torbox", err, key, readTorboxError);
    }
    if (!env || env.success === false || (env.error && env.error !== "")) {
      const reading = readTorboxError(env);
      throw new DebridError(
        `TorBox error: ${reading.text ?? "request failed"}`,
        reading.code ?? "provider",
        reading.providerCode,
      );
    }
    return env.data as T;
  }

  /** usenet item by id, with files; null while TorBox doesn't list it yet */
  async function item(id: number): Promise<UsenetItem | null> {
    try {
      const it = await call<UsenetItem | null>(`${TORBOX_BASE}/usenet/mylist`, {
        query: { id: String(id), bypass_cache: "true" },
      });
      return it && typeof it === "object" && !Array.isArray(it) ? it : null;
    } catch (err) {
      if (err instanceof DebridError && err.providerCode === "ITEM_NOT_FOUND") return null;
      throw err;
    }
  }

  async function findExisting(hash: string): Promise<UsenetItem | null> {
    let list: UsenetItem[] | null;
    try {
      list = await call<UsenetItem[] | null>(`${TORBOX_BASE}/usenet/mylist`, {
        query: { bypass_cache: "true" },
      });
    } catch (err) {
      if (err instanceof DebridError && err.providerCode === "ITEM_NOT_FOUND") return null;
      throw err;
    }
    return (Array.isArray(list) ? list : []).find((u) => u.hash?.toLowerCase() === hash) ?? null;
  }

  /** adds the NZB only when TorBox has it cached; null = not cached */
  async function addCached(target: UsenetPlayTarget): Promise<UsenetItem | "pending" | null> {
    let created: { usenetdownload_id?: number | null } | null;
    try {
      created = await call(`${TORBOX_BASE}/usenet/createusenetdownload`, {
        method: "POST",
        form: { link: target.nzb, add_only_if_cached: "true" },
      });
    } catch (err) {
      if (!(err instanceof DebridError)) throw err;
      if (err.code === "not_cached") return null;
      if (RACE_CODES.has(err.providerCode ?? "")) {
        return (await findExisting(target.infoHash)) ?? "pending";
      }
      throw err;
    }
    const id = created?.usenetdownload_id ?? 0;
    if (!(id > 0)) return null;
    return (await item(id)) ?? "pending";
  }

  async function resolveFresh(target: UsenetPlayTarget): Promise<ResolveResult> {
    const hash = target.infoHash;
    let found: UsenetItem | "pending" | null = await findExisting(hash);
    if (!found) found = await addCached(target);
    if (found === null) return failure("Not cached on TorBox Usenet", "not_cached");
    if (found === "pending") return { status: "downloading", progress: null };
    let it: UsenetItem = found;
    if (FAILED_STATES.test(it.download_state ?? "")) {
      return failure(`TorBox could not prepare this Usenet item (${it.download_state})`, "failed");
    }
    if (!(it.download_finished && it.download_present)) {
      const p = it.progress;
      return {
        status: "downloading",
        progress: typeof p === "number" ? Math.round(p * 1000) / 10 : null,
      };
    }
    if (!it.files?.length) it = (await item(it.id)) ?? it;
    const files = itemFiles(it.files);
    const file = chooseFile(files, target, deps.selectFile);
    if (!file) return failure("No playable file found in this Usenet item", "no_file");
    const query: Record<string, string> = {
      token: key,
      usenet_id: String(it.id),
      file_id: file.id,
      redirect: "false",
    };
    const ip = target.clientIp?.trim();
    if (ip) query.user_ip = ip;
    const url = await call<string>(`${TORBOX_BASE}/usenet/requestdl`, { query });
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) {
      return failure("TorBox returned no download link", "provider");
    }
    const filename = basename(
      it.files?.find((f) => String(f.id) === file.id)?.short_name ?? file.name,
    );
    await links.put(linkTarget(target), { url, filename });
    return { status: "ok", url, filename };
  }

  /** link-cache identity of a usenet play (kept apart from torrent hashes) */
  const linkTarget = (t: UsenetPlayTarget) => ({ ...t, infoHash: `usenet-${t.infoHash}` });

  return {
    async enabled() {
      const cacheKey = `plan:${await accountKeyHash("torbox", key)}`;
      const memo = await kv.get<number>(cacheKey);
      if (typeof memo === "number") return memo === TORBOX_PRO_PLAN;
      try {
        const me = await call<{ plan?: number } | null>(`${TORBOX_BASE}/user/me`);
        const plan = typeof me?.plan === "number" ? me.plan : -1;
        await kv.put(cacheKey, plan, TORBOX_PLAN_TTL_SECONDS);
        return plan === TORBOX_PRO_PLAN;
      } catch {
        return false;
      }
    },

    async search(meta, req, signal) {
      const path = usenetSearchPath(meta, req);
      if (!path) return [];
      let data: { nzbs?: SearchNzb[] } | null;
      try {
        data = await call(TORBOX_USENET_SEARCH_BASE + path, { signal });
      } catch (err) {
        // "Could not find metadata": TorBox has nothing for the title
        if (err instanceof DebridError && /could not find metadata/i.test(err.message)) return [];
        throw err;
      }
      const seen = new Set<string>();
      const out: UsenetResult[] = [];
      for (const n of Array.isArray(data?.nzbs) ? data.nzbs : []) {
        const r = mapNzb(n);
        if (r && !seen.has(r.hash)) {
          seen.add(r.hash);
          out.push(r);
        }
      }
      return out;
    },

    async checkCached(hashes) {
      const valid = [...new Set(hashes.map((h) => h.toLowerCase()))].filter(isUsenetHash);
      const out = new Map<string, DebridFile[]>();
      if (valid.length === 0) return out;
      const data = await call<{ hash?: string; files?: TorboxFile[] }[] | null>(
        `${TORBOX_BASE}/usenet/checkcached`,
        { method: "POST", query: { format: "list", list_files: "true" }, json: { hashes: valid } },
      );
      for (const it of Array.isArray(data) ? data : []) {
        if (it?.hash) out.set(it.hash.toLowerCase(), itemFiles(it.files));
      }
      return out;
    },

    async resolve(target) {
      const t = { ...target, infoHash: target.infoHash.toLowerCase() };
      if (!isUsenetHash(t.infoHash) || !isTorboxNzb(t.nzb)) {
        return failure("Invalid Usenet item", "failed");
      }
      const cached = await links.get(linkTarget(t));
      if (cached) return { status: "ok", url: cached.url, filename: cached.filename };
      try {
        return await resolveFresh(t);
      } catch (err) {
        return errorResult(toDebridError("torbox", err, key, readTorboxError));
      }
    },
  };
}
