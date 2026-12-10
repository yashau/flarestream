/**
 * Debrid-Link client (see debridlink-api.ts for the API facts).
 *
 * Debrid-Link has no documented batch cache check, so availability is unknown (null) for
 * every hash and costs no request. Playing a result checks it: POST /seedbox/add with the
 * bare info hash, which Debrid-Link adds only when it is already cached ("The hash is only
 * added if it is already cached on our servers"; a cached add uses none of the seedbox
 * limits). Its files carry the direct links. Not cached (notAddTorrent): cached-only
 * playback stops there with nothing added; with uncached playback allowed and our hourly
 * budget not used up, the magnet is added for a real download. The viewer IP goes in the
 * documented `ip` field ("useful for CDN selection") of every request that lists links.
 *
 * Calls are kept to the minimum (one add, at most one re-list), never retried:
 * floodDetected locks the key out for about an hour.
 */
import type {
  DebridFile,
  DebridProvider,
  EngineApi,
  PlayTarget,
  ResolveResult,
} from "../core/types.ts";
import { UncachedAddBudget } from "./budget.ts";
import {
  accountKeyHash,
  basename,
  chooseFile,
  DebridError,
  errorResult,
  failure,
  isInfoHash,
  LinkCache,
  magnetFor,
  toDebridError,
} from "./common.ts";
import {
  debridLinkCall,
  dlFile,
  dlFiles,
  needsFullList,
  progressOf,
  readDebridLinkError,
  readyLink,
  torrentId,
  type DlAccount,
  type DlCallOptions,
  type DlTorrent,
} from "./debridlink-api.ts";

/** seedbox links last as long as the torrent; re-resolve hourly all the same */
export const DEBRIDLINK_LINK_TTL_SECONDS = 3600;
/**
 * Our own guard on uncached adds per account and rolling hour (Debrid-Link publishes no
 * number; its maxTorrent / maxTransfer errors stay the hard limit).
 */
export const DEBRIDLINK_UNCACHED_ADDS_PER_HOUR = 10;
/**
 * A torrent the add answers with counts as added by this resolve when Debrid-Link created
 * it this recently. An add of a hash the account already holds may answer with the
 * existing torrent: that one is the person's own, never recorded for clean-up nor removed.
 */
export const DEBRIDLINK_FRESH_ADD_MS = 5 * 60_000;
/** the error Debrid-Link answers when a bare hash is not cached */
export const DEBRIDLINK_NOT_CACHED_CODE = "notAddTorrent";

const detail = readDebridLinkError;

export function createDebridLinkProvider(
  apiKey: string,
  deps: {
    selectFile: EngineApi["selectFile"];
    cache?: KVNamespace;
    timeoutMs?: number;
    now?: () => number;
  },
): DebridProvider {
  const key = apiKey.trim();
  const now = deps.now ?? Date.now;
  const links = new LinkCache("debridlink", key, deps.cache, DEBRIDLINK_LINK_TTL_SECONDS);
  const budget = new UncachedAddBudget({
    ns: deps.cache,
    account: accountKeyHash("debridlink", key),
    limit: DEBRIDLINK_UNCACHED_ADDS_PER_HOUR,
    now: deps.now,
  });

  async function call<T>(path: string, opts: DlCallOptions = {}): Promise<T | undefined> {
    return (await debridLinkCall<T>(key, path, { timeoutMs: deps.timeoutMs, ...opts })).value;
  }

  async function add(url: string, ip: string | null): Promise<DlTorrent> {
    const t = await call<DlTorrent>("/seedbox/add", {
      method: "POST",
      json: ip ? { url, ip } : { url },
    });
    if (!t || !torrentId(t)) {
      throw new DebridError("Debrid-Link did not accept the torrent", "provider");
    }
    return t;
  }

  /** the full file list (the add may list one zip, or no files yet) */
  async function fullList(t: DlTorrent, ip: string | null): Promise<DlTorrent> {
    const id = torrentId(t);
    if (!id || !needsFullList(t)) return t;
    const query: Record<string, string> = { ids: id };
    if (ip) query.ip = ip;
    const rows = await call<DlTorrent[]>("/seedbox/list", { query });
    const found = Array.isArray(rows) ? rows.find((r) => torrentId(r) === id) : undefined;
    return found ?? t;
  }

  async function remove(id: string): Promise<void> {
    try {
      await call<unknown>(`/seedbox/${encodeURIComponent(id)}/remove`, { method: "DELETE" });
    } catch {
      // best effort: the torrent just stays in the account
    }
  }

  const isFresh = (t: DlTorrent) =>
    typeof t.created === "number" && now() - t.created * 1000 < DEBRIDLINK_FRESH_ADD_MS;

  /** Adds the bare hash (cached only); null when Debrid-Link doesn't have it cached. */
  async function addIfCached(hash: string, ip: string | null): Promise<DlTorrent | null> {
    try {
      return await add(hash, ip);
    } catch (err) {
      if (err instanceof DebridError && err.providerCode === DEBRIDLINK_NOT_CACHED_CODE) {
        return null;
      }
      throw err;
    }
  }

  async function resolveFresh(target: PlayTarget): Promise<ResolveResult> {
    const hash = target.infoHash.toLowerCase();
    const ip = target.clientIp?.trim() || null;
    let torrent = await addIfCached(hash, ip);
    let queued = false;
    if (!torrent) {
      if (!target.allowUncached) return failure("Not cached on Debrid-Link", "not_cached");
      if (!(await budget.take())) {
        return failure(
          `Debrid-Link uncached-add limit reached (${DEBRIDLINK_UNCACHED_ADDS_PER_HOUR}/hour for this account)`,
          "uncached_limit",
        );
      }
      torrent = await add(magnetFor(hash, target.title), ip);
      queued = true;
    }
    const id = torrentId(torrent) ?? "";
    const addedNow = queued || isFresh(torrent);
    const added = addedNow ? { added: id } : {};
    // a failed re-list must not lose what this resolve added: carry on with the add's answer
    const first = torrent;
    torrent = await fullList(torrent, ip).catch(() => first);

    const files = dlFiles(torrent);
    const file: DebridFile | null =
      files.length > 0 ? chooseFile(files, target, deps.selectFile) : null;
    if (files.length > 0 && !file) {
      if (addedNow) await remove(id);
      return failure("No playable file found in this torrent", "no_file");
    }
    const listed = file ? dlFile(torrent, file.id) : null;
    const url = readyLink(listed);
    if (file && url) {
      const filename = basename(file.name);
      await links.put(target, { url, filename });
      return { status: "ok", url, filename, ...added };
    }
    // not downloaded (yet): a cached-only play never leaves a download it started behind
    if (!target.allowUncached && addedNow) {
      await remove(id);
      return failure("Not cached on Debrid-Link", "not_cached");
    }
    return {
      status: "downloading",
      progress: progressOf(torrent, listed),
      ...(queued ? { queued: true } : {}),
      ...added,
    };
  }

  return {
    id: "debridlink",

    async checkAvailability(hashes) {
      // no documented batch cache check: unknown, and no request (see the header)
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
        return errorResult(toDebridError("debridlink", err, key, detail));
      }
    },

    async test() {
      try {
        const me = await call<DlAccount>("/account/infos");
        return describeAccount(me, now());
      } catch (err) {
        return { ok: false, detail: toDebridError("debridlink", err, key, detail).message };
      }
    },
  };
}

/** warning shown when Debrid-Link reports the caller's address as a server */
export const SERVER_DETECTED_NOTE =
  "Debrid-Link flags this Worker's address as a server (serverDetected)";

/** "premium, expires 2027-01-31" (+ the serverDetected warning); ok only for premium */
export function describeAccount(
  me: DlAccount | null | undefined,
  nowMs: number,
): { ok: boolean; detail: string } {
  const type = me?.accountType;
  const server = me?.serverDetected === true ? `; ${SERVER_DETECTED_NOTE}` : "";
  if (type === 2) return { ok: true, detail: `lifetime premium${server}` };
  if (type === 1) {
    const left = typeof me?.premiumLeft === "number" ? me.premiumLeft : 0;
    const expires =
      left > 0 ? `, expires ${new Date(nowMs + left * 1000).toISOString().slice(0, 10)}` : "";
    return { ok: true, detail: `premium${expires}${server}` };
  }
  const what = type === 0 ? "free" : "unknown";
  return { ok: false, detail: `${what} account (premium required)${server}` };
}
