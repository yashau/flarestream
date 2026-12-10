/**
 * TorBox (https://api.torbox.app/v1/api, Authorization: Bearer <key>). See torbox-api.ts
 * for the API facts this relies on.
 *
 * Resolve flow: link cache → mylist (bypass_cache, files=false; the one matching torrent
 * is then read by id for its files) → queued list → createtorrent with
 * add_only_if_cached (free of the hourly budget) → only if the caller allows uncached
 * playback and our budget has room: a real (uncached) add. Ready means
 * download_finished && download_present. requestdl is called server-side with
 * redirect=false (never hand out the permalink, which is our own request URL with the
 * token) and user_ip = viewer IP; the CDN link it returns goes to the player as-is.
 */
import type {
  Availability,
  DebridFile,
  DebridProvider,
  EngineApi,
  PlayTarget,
  ResolveErrorCode,
  ResolveResult,
} from "../core/types.ts";
import { fetchJson } from "../lib/http.ts";
import { createKvCache, sha256Hex } from "../lib/kv-cache.ts";
import { UncachedAddBudget } from "./budget.ts";
import {
  accountKeyHash,
  basename,
  chooseFile,
  chunk,
  DebridError,
  errorResult,
  failure,
  isInfoHash,
  LinkCache,
  magnetFor,
  toDebridError,
} from "./common.ts";
import {
  activeSlots,
  matchHintedFile,
  slotLimit,
  parseCheckcached,
  readTorboxError,
  torrentFiles,
  type CreateResult,
  type Envelope,
  type QueuedItem,
  type TorboxTorrent,
} from "./torbox-api.ts";

export const TORBOX_BASE = "https://api.torbox.app/v1/api";
/** hashes per checkcached POST */
export const TORBOX_CHECK_BATCH = 500;
/** TorBox's per-token budget of uncached adds per rolling hour (shared by all viewers) */
export const TORBOX_UNCACHED_ADDS_PER_HOUR = 60;
/** TorBox opens a requestdl link for 3 h to *start*; keep well inside that */
export const TORBOX_LINK_TTL_SECONDS = 2.5 * 3600;
/** an availability answer in which every hash is cached */
export const TORBOX_AVAILABILITY_TTL_SECONDS = 30 * 60;
/**
 * ... and one with a "not cached" hash (KV's minimum): a torrent someone has just started
 * downloading turns ⚡ on the next stream-list refresh, never after a stale "not cached"
 */
export const TORBOX_NEGATIVE_TTL_SECONDS = 60;
/** availability answers (hash -> Availability) and plan slots; shape pinned by cache-shapes.test.ts */
export const TORBOX_AVAILABILITY_PREFIX = "tb:avail:v2:";
/** createtorrent `seed` preference: 1 auto, 2 seed, 3 don't seed */
export const TORBOX_SEED_PREFERENCE = "3";
const CHECK_CONCURRENCY = 3;
const FAILED_STATES = /^(failed|error|missingfiles)/i;
export const TORBOX_PLAN_NAMES: Record<number, string> = {
  0: "free",
  1: "essential",
  2: "pro",
  3: "standard",
};
const RACE_CODES = new Set(["DUPLICATE_ITEM", "DIFF_ISSUE"]);
/** errors about the account itself: no point treating them as "unknown availability" */
const ACCOUNT_CODES: ReadonlySet<ResolveErrorCode> = new Set(["auth", "subscription"]);

const detail = readTorboxError;

/**
 * TorBox answers an empty list (mylist, queued/getqueued) or an unknown id with
 * error ITEM_NOT_FOUND (HTTP 404, or 200 with success true) and data null: that is
 * "nothing there", not a failure.
 */
async function orNotFound<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (err) {
    if (err instanceof DebridError && err.providerCode === "ITEM_NOT_FOUND") return null;
    throw err;
  }
}

/** queued: the torrent was added uncached by this call; added: this call added it (cached or not) */
type AddOutcome =
  | { torrent: TorboxTorrent; queued?: boolean; added?: boolean }
  | { result: ResolveResult };

export function createTorboxProvider(
  apiKey: string,
  deps: {
    selectFile: EngineApi["selectFile"];
    cache?: KVNamespace;
    timeoutMs?: number;
    now?: () => number;
  },
): DebridProvider {
  const key = apiKey.trim();
  const links = new LinkCache("torbox", key, deps.cache, TORBOX_LINK_TTL_SECONDS);
  const availabilityCache = createKvCache(deps.cache, TORBOX_AVAILABILITY_PREFIX);
  const budget = new UncachedAddBudget({
    ns: deps.cache,
    account: accountKeyHash("torbox", key),
    limit: TORBOX_UNCACHED_ADDS_PER_HOUR,
    now: deps.now,
  });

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
      // createtorrent is documented as multipart/form-data
      const form = new FormData();
      for (const [k, v] of Object.entries(init.form)) form.set(k, v);
      body = form;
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
      const reading = detail(env);
      const auth = reading.code === "auth";
      throw new DebridError(
        `TorBox ${auth ? "rejected the API key" : "error"}: ${reading.text ?? "request failed"}`,
        reading.code ?? "provider",
        reading.providerCode,
      );
    }
    return env.data as T;
  }

  /**
   * One checkcached POST; null when the chunk failed (→ unknown, not "uncached"). Account
   * problems (rejected key, expired plan) throw; other failures go to `failures` if given.
   */
  async function checkChunk(
    hashes: string[],
    failures?: unknown[],
  ): Promise<Map<string, DebridFile[]> | null> {
    try {
      const data = await call<unknown>("/torrents/checkcached", {
        method: "POST",
        query: { format: "list", list_files: "true" },
        json: { hashes },
        retryUnsafe: true,
      });
      return parseCheckcached(data);
    } catch (err) {
      if (err instanceof DebridError && ACCOUNT_CODES.has(err.code)) throw err;
      failures?.push(err);
      return null;
    }
  }

  /** Throws the first chunk's error when every chunk failed (TorBox down / rate limited). */
  async function availability(hashes: string[]): Promise<Map<string, Availability>> {
    const out = new Map<string, Availability>();
    const batches = chunk(hashes, TORBOX_CHECK_BATCH);
    const failures: unknown[] = [];
    for (let i = 0; i < batches.length; i += CHECK_CONCURRENCY) {
      const group = batches.slice(i, i + CHECK_CONCURRENCY);
      const results = await Promise.all(group.map((b) => checkChunk(b, failures)));
      group.forEach((batch, j) => {
        const found = results[j];
        for (const h of batch) {
          if (!found) out.set(h, { cached: null });
          else {
            const files = found.get(h);
            out.set(h, files ? { cached: true, files } : { cached: false });
          }
        }
      });
    }
    if (batches.length > 0 && failures.length === batches.length) throw failures[0];
    return out;
  }

  /** Files TorBox listed for one hash in checkcached (for mapping a file hint). */
  async function cachedFilesFor(hash: string): Promise<DebridFile[] | null> {
    const memo = await availabilityCache.get<Record<string, Availability>>(`one:${hash}`);
    const known = memo?.[hash];
    if (known) return known.files ?? null;
    const found = await checkChunk([hash]);
    const files = found?.get(hash) ?? null;
    if (found) {
      const entry: Availability = files ? { cached: true, files } : { cached: false };
      await availabilityCache.put(
        `one:${hash}`,
        { [hash]: entry },
        TORBOX_AVAILABILITY_TTL_SECONDS,
      );
    }
    return files;
  }

  /**
   * The account's torrents WITHOUT their files: with files, season packs make this body
   * large and slow enough to time out. Files come from getTorrent(id) when needed.
   */
  async function myList(): Promise<TorboxTorrent[]> {
    const list = await orNotFound(
      call<TorboxTorrent[] | null>("/torrents/mylist", {
        query: { bypass_cache: "true", files: "false" },
      }),
    );
    return Array.isArray(list) ? list : [];
  }

  async function findExisting(hash: string): Promise<TorboxTorrent | null> {
    return (
      (await myList()).find(
        (t) =>
          t.hash?.toLowerCase() === hash ||
          (Array.isArray(t.alternative_hashes) &&
            t.alternative_hashes.some((h) => typeof h === "string" && h.toLowerCase() === hash)),
      ) ?? null
    );
  }

  /** Plan slot limit from user/me, cached for an hour (plans rarely change). */
  async function planSlots(): Promise<number> {
    const cacheKey = `slots:${await accountKeyHash("torbox", key)}`;
    const memo = await availabilityCache.get<number>(cacheKey);
    if (typeof memo === "number") return memo;
    const me = await call<{ plan?: number; additional_concurrent_slots?: number } | null>(
      "/user/me",
    );
    const limit = slotLimit(me?.plan, me?.additional_concurrent_slots);
    await availabilityCache.put(cacheKey, limit, 3600);
    return limit;
  }

  async function isQueued(hash: string): Promise<boolean> {
    const list = await orNotFound(
      call<QueuedItem[] | null>("/queued/getqueued", {
        query: { type: "torrent", bypass_cache: "true" },
      }),
    );
    return (Array.isArray(list) ? list : []).some((q) => q.hash?.toLowerCase() === hash);
  }

  async function getTorrent(id: number): Promise<TorboxTorrent | null> {
    // just after createtorrent the item may not be listed yet: ITEM_NOT_FOUND → not ready
    const t = await orNotFound(
      call<TorboxTorrent | null>("/torrents/mylist", {
        query: { id: String(id), bypass_cache: "true" },
      }),
    );
    return t && typeof t === "object" && !Array.isArray(t) ? t : null;
  }

  async function create(target: PlayTarget, onlyIfCached: boolean): Promise<AddOutcome> {
    const hash = target.infoHash.toLowerCase();
    const form: Record<string, string> = {
      magnet: magnetFor(hash, target.title),
      seed: TORBOX_SEED_PREFERENCE,
      allow_zip: "false",
    };
    if (onlyIfCached) form.add_only_if_cached = "true";
    let created: CreateResult | null;
    try {
      created = await call<CreateResult | null>("/torrents/createtorrent", {
        method: "POST",
        form,
      });
    } catch (err) {
      if (err instanceof DebridError && RACE_CODES.has(err.providerCode ?? "")) {
        // TorBox already has it (race with another viewer, or added meanwhile): re-read.
        const existing = await findExisting(hash);
        if (existing) return { torrent: existing };
        if (await isQueued(hash)) return { result: { status: "downloading", progress: null } };
      }
      throw err;
    }
    const torrentId = created?.torrent_id ?? 0;
    if (torrentId > 0) {
      const t = await getTorrent(torrentId);
      return t
        ? { torrent: t, added: true }
        : { result: { status: "downloading", progress: null, added: String(torrentId) } };
    }
    // queued_id without a torrent id: queued, nothing to poll yet
    return { result: { status: "downloading", progress: null } };
  }

  async function add(target: PlayTarget): Promise<AddOutcome> {
    try {
      return await create(target, true);
    } catch (err) {
      if (!(err instanceof DebridError) || err.code !== "not_cached") throw err;
    }
    if (!target.allowUncached) {
      return { result: failure("Not cached on TorBox", "not_cached") };
    }
    // An uncached add needs a free download slot (cached items use none). TorBox doesn't
    // report slots in use, so count active items ourselves; never queue (TorBox works its
    // queue only every few hours, useless for playback).
    const [limit, active] = await Promise.all([planSlots(), myList().then(activeSlots)]);
    if (active >= limit) return { result: slotsBusy(limit) };
    if (!(await budget.take())) {
      return {
        result: failure(
          `TorBox uncached-add limit reached (${TORBOX_UNCACHED_ADDS_PER_HOUR}/hour for this account)`,
          "uncached_limit",
        ),
      };
    }
    try {
      const out = await create(target, false);
      if ("torrent" in out) return { ...out, queued: true };
      return out.result.status === "downloading"
        ? { result: { ...out.result, queued: true } }
        : out;
    } catch (err) {
      if (err instanceof DebridError && err.providerCode === "ACTIVE_LIMIT") {
        return { result: slotsBusy(null) };
      }
      throw err;
    }
  }

  function slotsBusy(limit: number | null): ResolveResult {
    const n = limit === null ? "" : ` (${limit} on this plan)`;
    return failure(
      `All TorBox download slots are busy${n}; try a cached release or wait for a download to finish`,
      "no_slot",
    );
  }

  async function hintedFile(target: PlayTarget, files: DebridFile[]): Promise<DebridFile | null> {
    if (target.fileId == null || target.fileId === "") return null;
    const listed = await cachedFilesFor(target.infoHash.toLowerCase()).catch(() => null);
    const hint = listed?.find((f) => f.id === target.fileId);
    return hint ? matchHintedFile(files, hint) : null;
  }

  async function resolveFresh(target: PlayTarget): Promise<ResolveResult> {
    const hash = target.infoHash.toLowerCase();
    let torrent = await findExisting(hash);
    let queued = false;
    let added: string | undefined;
    if (!torrent) {
      if (await isQueued(hash)) return { status: "downloading", progress: null };
      const outcome = await add(target);
      if ("result" in outcome) return outcome.result;
      torrent = outcome.torrent;
      queued = outcome.queued === true;
      if (outcome.added) added = String(torrent.id);
    }
    if (FAILED_STATES.test(torrent.download_state ?? "")) {
      return failure(
        `TorBox could not download this torrent (${torrent.download_state})`,
        "failed",
      );
    }
    if (!(torrent.download_finished && torrent.download_present)) {
      const p = torrent.progress;
      return {
        status: "downloading",
        progress: typeof p === "number" ? Math.round(p * 1000) / 10 : null,
        ...(queued ? { queued: true } : {}),
        ...(added ? { added } : {}),
      };
    }
    if (!torrent.files?.length) {
      // found in the file-less list: read just this torrent, with its files
      torrent = (await getTorrent(torrent.id)) ?? torrent;
    }
    const files = torrentFiles(torrent);
    // TorBox ids are TorBox's own: never use the hint as an id, map it by name/size.
    const file = chooseFile(
      files,
      { ...target, fileId: null },
      deps.selectFile,
      await hintedFile(target, files),
    );
    if (!file) return failure("No playable file found in this torrent", "no_file");
    const query: Record<string, string> = {
      token: key,
      torrent_id: String(torrent.id),
      file_id: file.id,
      redirect: "false",
    };
    const ip = target.clientIp?.trim();
    if (ip) query.user_ip = ip;
    const url = await call<string>("/torrents/requestdl", { query });
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) {
      return failure("TorBox returned no download link", "provider");
    }
    // TorBox signs this link with the account token. Handing it to the player is an owner
    // decision; it is kept server-side otherwise: never logged, never put in an event or an
    // error message (the play route records only the file name).
    const filename = basename(
      torrent.files?.find((f) => String(f.id) === file.id)?.short_name ?? file.name,
    );
    await links.put(target, { url, filename });
    return { status: "ok", url, filename, ...(added ? { added } : {}) };
  }

  return {
    id: "torbox",

    async checkAvailability(hashes) {
      const valid = [...new Set(hashes.map((h) => h.toLowerCase()))].filter(isInfoHash).sort();
      let byLower = new Map<string, Availability>();
      if (valid.length > 0) {
        // TorBox's cache is global (not per account), so one key per hash set is enough.
        const setKey = await sha256Hex(valid.join(","));
        const memo = await availabilityCache.get<Record<string, Availability>>(`set:${setKey}`);
        if (memo) byLower = new Map(Object.entries(memo));
        else {
          byLower = await availability(valid);
          const complete = [...byLower.values()].every((a) => a.cached !== null);
          if (complete) {
            const allCached = [...byLower.values()].every((a) => a.cached === true);
            await availabilityCache.put(
              `set:${setKey}`,
              Object.fromEntries(byLower),
              allCached ? TORBOX_AVAILABILITY_TTL_SECONDS : TORBOX_NEGATIVE_TTL_SECONDS,
            );
          }
        }
      }
      // keyed by the caller's strings (lowercase hex is the norm)
      const out = new Map<string, Availability>();
      for (const h of hashes) out.set(h, byLower.get(h.toLowerCase()) ?? { cached: null });
      return out;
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
        const plan = TORBOX_PLAN_NAMES[me?.plan ?? -1] ?? "unknown";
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
