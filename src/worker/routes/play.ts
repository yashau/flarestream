/**
 * GET /u/:token/play/:hash/:name — resolve a stream to a debrid link on click.
 *
 * - Always answers 307 (method-preserving, never cached): to the debrid link, or to one
 *   of our short status videos (public/status/) so the player shows a readable message
 *   instead of a generic error.
 * - Players hit this URL several times per click (HEAD, range probes, retries). Requests
 *   for the same addon + hash + file + episode + client IP within PLAY_COALESCE_S share
 *   one resolve and record one play event:
 *     1. a per-isolate map holds the in-flight / recent result (covers concurrent requests
 *        on one isolate, and works where the Cache API is a no-op, e.g. workers.dev);
 *     2. the Cache API holds the result for the datacenter (covers other isolates).
 *   KV is not used: it is eventually consistent (a marker written now may be invisible
 *   for up to a minute), its minimum TTL is 60 s, and every write spends the daily quota.
 * - Uncached results (TorBox account + filters with cachedOnly off, debrid/uncached.ts):
 *   the click queues a real download (the debrid layer checks free slots and the account's
 *   hourly budget) and plays the "downloading" video; later clicks play the file once it
 *   is ready. Each person may start UNCACHED_ADDS_PER_PERSON_PER_HOUR downloads per hour,
 *   counted from their 'queued' events in D1; over that only cached results play and an
 *   uncached one gets the "hourly limit" video (status.ts maps every outcome to a video).
 */
import type { PlayTarget, ResolveErrorCode, ResolveResult } from "../core/types.ts";
import { queuesUncached, UNCACHED_ADDS_PER_PERSON_PER_HOUR } from "../debrid/uncached.ts";
import type { AddonRecord, FailedHashRecord, Repo } from "../db/repo.ts";
import { edgeJson } from "../lib/edge-cache.ts";
import { pinAfterPlay } from "../pack-pin.ts";
import { precacheNext } from "../precache-next.ts";
import { errorMessage, redact } from "../lib/env.ts";
import { defer, originOf, type C, type ServerCtx } from "./context.ts";
import { openAccount } from "./debrid-account.ts";
import { PLAY_DEDUPE_S, recordEvent, recordEventOnce } from "./events.ts";
import { STATUS_VIDEOS, statusVideoFor } from "./status.ts";

/** repeated requests for the same play target within this window share one resolve */
export const PLAY_COALESCE_S = 45;

export { STATUS_VIDEOS, statusVideoFor, type StatusVideo } from "./status.ts";

const HASH_RE = /^[0-9a-fA-F]{40}$/;
const TITLE_ID_RE = /^(tt\d{1,10}|tmdb:\d{1,10}|tvdb:\d{1,10})$/;
const AIR_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MEMO_MAX = 500;

/**
 * How long a hash stays hidden from stream lists (all addons) after playback failed:
 * "failed" = dead / virus / bad magnet / provider error state (may recover, e.g. new seeders);
 * "blocked" = the provider refuses the content (infringing), which rarely changes.
 */
export const FAILED_HASH_TTL_DAYS: Partial<Record<ResolveErrorCode, number>> = {
  failed: 7,
  blocked: 90,
};

/** The mark to record for a failed resolve, or null when the failure isn't about the torrent. */
export function failedHashMark(
  infoHash: string,
  code: ResolveErrorCode | undefined,
  nowMs: number,
): FailedHashRecord | null {
  const days = code ? FAILED_HASH_TTL_DAYS[code] : undefined;
  if (!code || days === undefined) return null;
  return {
    hash: infoHash.toLowerCase(),
    reason: code,
    until: new Date(nowMs + days * 86_400_000).toISOString(),
    at: new Date(nowMs).toISOString(),
  };
}

function intParam(v: string | undefined): number | null {
  if (v === undefined || !/^\d{1,5}$/.test(v)) return null;
  return Number(v);
}

interface Memo {
  expires: number;
  result: Promise<ResolveResult>;
}

export type LoadAddon = (c: C) => Promise<{ addon: AddonRecord; repo: Repo } | null>;

/** called once per resolved play (the request that resolved it, not the coalesced repeats) */
export type OnPlay = (c: C, repo: Repo, addon: AddonRecord) => void;

export function playHandler(sc: ServerCtx, load: LoadAddon, onPlay?: OnPlay) {
  /** per-isolate: one app instance per isolate */
  const memo = new Map<string, Memo>();

  function remember(key: string, result: Promise<ResolveResult>) {
    const now = sc.now();
    if (memo.size >= MEMO_MAX) {
      for (const [k, m] of memo) if (m.expires <= now) memo.delete(k);
      if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value ?? "");
    }
    memo.set(key, { expires: now + PLAY_COALESCE_S * 1000, result });
  }

  return async (c: C) => {
    const found = await load(c);
    if (!found) return null;
    const { addon, repo } = found;
    const hash = c.req.param("hash") ?? "";
    if (!HASH_RE.test(hash)) return null;
    const name = c.req.param("name") ?? null;
    const season = intParam(c.req.query("s"));
    const episode = intParam(c.req.query("e"));
    const titleId = c.req.query("m");
    const airDate = c.req.query("d");
    const clientIp = c.req.header("CF-Connecting-IP")?.trim() || null;
    const target: PlayTarget = {
      infoHash: hash.toLowerCase(),
      type: season !== null && episode !== null ? "series" : "movie",
      season,
      episode,
      fileId: c.req.query("f") || null,
      title: name,
      absoluteEpisode: intParam(c.req.query("a")),
      airDate: airDate && AIR_DATE_RE.test(airDate) ? airDate : null,
      clientIp,
    };
    const fields = {
      mediaType: target.type,
      season,
      episode,
      imdbId: titleId && TITLE_ID_RE.test(titleId) ? titleId : null,
    };
    const origin = originOf(c);
    const key = [addon.id, target.infoHash, target.fileId ?? "", season, episode, clientIp].join(
      "|",
    );
    const shared = edgeJson(sc.edgeCache(c.env), origin, "play");

    const recordOutcome = (result: ResolveResult) => {
      defer(c, () => shared.put(key, result, PLAY_COALESCE_S));
      recordLibrary(c, sc, repo, addon.debridAccountId, target.infoHash, name, result);
      if (result.status === "ok") {
        onPlay?.(c, repo, addon);
        const release = result.filename ?? name;
        // the learned database counts plays (no-op for hashes it never saw)
        const playedAt = new Date(sc.now()).toISOString();
        defer(c, () => repo.recordLearnedPlay(target.infoHash, playedAt));
        // an episode from a pack pins that pack for the show's next episodes (pack-pin.ts)
        if (fields.imdbId && season !== null && episode !== null && name) {
          const pin = pinAfterPlay(sc.deps.engine.parseRelease(name), target.infoHash);
          const show = fields.imdbId;
          if (pin !== undefined) defer(c, () => repo.setPackPin(addon.id, show, pin, playedAt));
        }
        // opt-in: get the next episode ready on the debrid service (precache-next.ts)
        if (addon.filters.precacheNext && fields.imdbId && season !== null && episode !== null) {
          const titleId = fields.imdbId;
          defer(c, () =>
            precacheNext({
              addon,
              repo,
              env: c.env,
              deps: sc.deps,
              origin,
              now: () => sc.now(),
              background: (work) => defer(c, work),
              titleId,
              season,
              episode,
              release: name,
              underPersonCap: () => underPersonCap(sc, repo, addon),
            }),
          );
        }
        recordEventOnce(
          c,
          sc,
          repo,
          addon,
          {
            ...fields,
            kind: "play",
            title: release ? sc.deps.engine.parseRelease(release).title || null : null,
            detail: release,
          },
          // episode included so distinct episodes of one season pack count separately
          `play:${addon.id}:${target.infoHash}:${season ?? ""}:${episode ?? ""}`,
          PLAY_DEDUPE_S,
        );
      } else if (result.status === "downloading" && result.queued) {
        // not deduped: these rows are the per-person hourly count
        recordEvent(c, sc, repo, addon, {
          ...fields,
          kind: "queued",
          title: name ? sc.deps.engine.parseRelease(name).title || null : null,
          detail: name,
        });
      } else if (result.status === "error") {
        recordEvent(c, sc, repo, addon, { ...fields, kind: "error", detail: result.message });
        const mark = failedHashMark(target.infoHash, result.code, sc.now());
        if (mark) defer(c, () => repo.recordFailedHash(mark));
      }
    };

    let result: ResolveResult;
    const recent = memo.get(key);
    if (recent && recent.expires > sc.now()) {
      result = await recent.result;
    } else {
      // registered before any await, so concurrent requests on this isolate join this one
      const lead = (async () => {
        const known = await shared.get<ResolveResult>(key);
        if (known) return { result: known, fresh: false };
        return { result: await resolveTarget(c, sc, repo, addon, target), fresh: true };
      })();
      remember(
        key,
        lead.then((l) => l.result),
      );
      const { result: outcome, fresh } = await lead;
      result = outcome;
      // only the request that actually resolved shares the outcome and records the event
      if (fresh) recordOutcome(outcome);
    }

    c.header("Cache-Control", "no-store");
    if (result.status === "ok") return c.redirect(result.url, 307);
    return c.redirect(`${origin}${STATUS_VIDEOS[statusVideoFor(result)]}`, 307);
  };
}

/**
 * Library clean-up bookkeeping (library-cleanup.ts): a torrent this play added to the account
 * is recorded as FlareStream's; every successful play marks the hash as watched.
 */
function recordLibrary(
  c: C,
  sc: ServerCtx,
  repo: Repo,
  accountId: string,
  hash: string,
  name: string | null,
  result: ResolveResult,
) {
  const at = new Date(sc.now()).toISOString();
  const added = result.status === "error" ? undefined : result.added;
  if (added) {
    const rec = { accountId, itemId: added, hash, title: name, addedAt: at, playedAt: at };
    defer(c, () => repo.recordLibraryAdd(rec));
  } else if (result.status === "ok") {
    defer(c, () => repo.touchLibraryAdd(accountId, hash, at));
  }
}

/** Whether this addon may start another uncached download this hour (D1 unreadable → no). */
async function underPersonCap(sc: ServerCtx, repo: Repo, addon: AddonRecord): Promise<boolean> {
  const since = new Date(sc.now() - 3600_000).toISOString();
  try {
    return (await repo.countEvents(addon.id, "queued", since)) < UNCACHED_ADDS_PER_PERSON_PER_HOUR;
  } catch {
    return false;
  }
}

/** Never throws; error messages are redacted. */
async function resolveTarget(
  c: C,
  sc: ServerCtx,
  repo: Repo,
  addon: AddonRecord,
  target: PlayTarget,
): Promise<ResolveResult> {
  const opened = await openAccount(c.env, repo, addon.debridAccountId);
  if (!opened.ok) return { status: "error", message: opened.message };
  const { account } = opened;
  try {
    // Uncached TorBox results queue a real download, up to the per-person hourly cap.
    let play = target;
    let capped = false;
    if (queuesUncached(account.provider, addon.filters)) {
      if (await underPersonCap(sc, repo, addon)) play = { ...target, allowUncached: true };
      else capped = true;
    }
    const debrid = sc.deps.integrations.createDebridProvider(account.provider, account.apiKey, {
      selectFile: (files, t) => sc.deps.engine.selectFile(files, t),
      cache: c.env.CACHE,
    });
    const result = await debrid.resolve(play);
    if (capped && result.status === "error" && result.code === "not_cached") {
      return {
        status: "error",
        code: "person_limit",
        message: `play failed: this addon reached its limit of ${UNCACHED_ADDS_PER_PERSON_PER_HOUR} new downloads per hour`,
      };
    }
    if (result.status !== "error") return result;
    return {
      ...result,
      message: redact(`play failed: ${result.message}`, c.env, [account.apiKey]),
    };
  } catch (err) {
    return {
      status: "error",
      message: redact(`play failed: ${errorMessage(err)}`, c.env, [account.apiKey]),
    };
  }
}
