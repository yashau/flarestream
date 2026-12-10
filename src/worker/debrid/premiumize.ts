/**
 * Premiumize (https://www.premiumize.me/api, Authorization: Bearer <key>). See
 * premiumize-api.ts for the API facts this relies on.
 *
 * Resolve flow: link cache → cache/check for the one hash → cached: transfer/directdl
 * (every file with its direct link; nothing is added to the account) and the engine picks
 * the file. Not cached: a transfer this account started for the hash earlier (remembered
 * in KV, Premiumize transfers carry no hash) reports its progress; otherwise, only when
 * the caller allows uncached playback and the hourly budget has room, transfer/create
 * starts a real download (reported as `queued` and `added`).
 *
 * The Worker asks for the link and the player streams it from another IP. Premiumize's
 * terms object to one account being used "with several IPs in a short time period"; each
 * account serves one person (descriptor maxAddons), which is what the terms allow.
 */
import type {
  Availability,
  DebridProvider,
  EngineApi,
  PlayTarget,
  ResolveResult,
} from "../core/types.ts";
import { fetchJson, redactSecrets } from "../lib/http.ts";
import { createKvCache } from "../lib/kv-cache.ts";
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
  directFiles,
  isSuccess,
  PREMIUMIZE_BASE,
  premiumUntil,
  readPremiumizeError,
  type PmAccount,
  type PmCacheCheck,
  type PmDirectDl,
  type PmEnvelope,
  type PmTransfer,
} from "./premiumize-api.ts";

/** items per cache/check POST (no documented limit; 100 keeps the form body small) */
export const PREMIUMIZE_CHECK_BATCH = 100;
/** cache/check POSTs in flight at once */
const CHECK_CONCURRENCY = 3;
/** link lifetime is not documented: keep resolved links for an hour */
export const PREMIUMIZE_LINK_TTL_SECONDS = 3600;
/**
 * Our own budget of uncached transfers per account and rolling hour. Premiumize documents
 * no number (fair use is counted in points), so this stays well below anything sensible.
 */
export const PREMIUMIZE_UNCACHED_ADDS_PER_HOUR = 20;
/** how long a started transfer is remembered for its hash (progress on later clicks) */
export const PREMIUMIZE_TRANSFER_TTL_SECONDS = 2 * 86_400;
/** hash → id of a transfer this account started (KV, per account) */
export const PREMIUMIZE_TRANSFER_PREFIX = "pm:xfer:v1:";

const detail = readPremiumizeError;

type Form = [string, string][];

export function createPremiumizeProvider(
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
  const links = new LinkCache("premiumize", key, deps.cache, PREMIUMIZE_LINK_TTL_SECONDS);
  const transfers = createKvCache(deps.cache, PREMIUMIZE_TRANSFER_PREFIX);
  const accountHash = accountKeyHash("premiumize", key);
  const budget = new UncachedAddBudget({
    ns: deps.cache,
    account: accountHash,
    limit: PREMIUMIZE_UNCACHED_ADDS_PER_HOUR,
    now: deps.now,
  });

  /** an error envelope (HTTP 200) as a DebridError; the message never holds the key */
  function envelopeError(body: unknown): DebridError {
    const r = detail(body);
    const text = r.text ? `: ${redactSecrets(r.text, [key]).slice(0, 200)}` : "";
    const lead =
      r.code === "auth"
        ? "Premiumize rejected the API key"
        : r.code === "rate_limited"
          ? "Premiumize rate limit reached"
          : "Premiumize error";
    return new DebridError(`${lead}${text}`, r.code ?? "provider", r.providerCode);
  }

  async function call<T extends PmEnvelope>(
    path: string,
    init: { form?: Form; retryUnsafe?: boolean } = {},
  ): Promise<T> {
    let body: T;
    try {
      body = await fetchJson<T>(PREMIUMIZE_BASE + path, {
        method: init.form ? "POST" : "GET",
        headers: { authorization: `Bearer ${key}` },
        body: init.form ? new URLSearchParams(init.form) : undefined,
        label: "Premiumize",
        secrets: [key],
        timeoutMs: deps.timeoutMs ?? 10_000,
        retryUnsafe: init.retryUnsafe ?? false,
      });
    } catch (err) {
      throw toDebridError("premiumize", err, key, detail);
    }
    if (!isSuccess(body)) throw envelopeError(body);
    return body;
  }

  /** cached? per hash, in input order; throws on any failure */
  async function checkChunk(hashes: string[]): Promise<boolean[]> {
    const form: Form = hashes.map((h) => ["items[]", magnetFor(h)]);
    // a read: safe to retry on 5xx / network errors
    const res = await call<PmCacheCheck>("/cache/check", { form, retryUnsafe: true });
    const flags = Array.isArray(res.response) ? res.response : [];
    return hashes.map((_, i) => flags[i] === true);
  }

  async function availability(hashes: string[]): Promise<Map<string, Availability>> {
    const out = new Map<string, Availability>();
    const batches = chunk(hashes, PREMIUMIZE_CHECK_BATCH);
    const failures: DebridError[] = [];
    for (let i = 0; i < batches.length; i += CHECK_CONCURRENCY) {
      const group = batches.slice(i, i + CHECK_CONCURRENCY);
      const results = await Promise.all(
        group.map((b) =>
          checkChunk(b).catch((err: unknown) => {
            const e = toDebridError("premiumize", err, key, detail);
            failures.push(e);
            return null;
          }),
        ),
      );
      group.forEach((batch, j) => {
        const found = results[j];
        batch.forEach((h, k) =>
          out.set(h, found ? { cached: found[k] === true } : { cached: null }),
        );
      });
    }
    // the account itself is refused (bad key, not premium): say so instead of "unknown"
    const accountProblem = failures.find((e) => e.code === "auth" || e.code === "subscription");
    if (accountProblem || (batches.length > 0 && failures.length === batches.length)) {
      throw accountProblem ?? failures[0];
    }
    return out;
  }

  const transferKey = async (hash: string) => `${await accountHash}:${hash}`;

  /** Plays a cached item through directdl. */
  async function playCached(target: PlayTarget, hash: string): Promise<ResolveResult> {
    const dl = await call<PmDirectDl>("/transfer/directdl", {
      form: [["src", magnetFor(hash, target.title)]],
    });
    const listed = directFiles(dl);
    if (listed.length === 0)
      return failure("Premiumize listed no files for this torrent", "provider");
    const file = chooseFile(
      listed.map((l) => l.file),
      target,
      deps.selectFile,
    );
    const link = file ? listed.find((l) => l.file.id === file.id)?.link : undefined;
    if (!file || !link) return failure("No playable file found in this torrent", "no_file");
    const filename = basename(file.name);
    await links.put(target, { url: link, filename });
    return { status: "ok", url: link, filename };
  }

  /** The transfer this account started for `hash`, while Premiumize still lists it. */
  async function knownTransfer(hash: string): Promise<PmTransfer | null> {
    const id = await transfers.get<string>(await transferKey(hash));
    if (!id) return null;
    const list = await call<PmEnvelope & { transfers?: PmTransfer[] }>("/transfer/list");
    return (list.transfers ?? []).find((t) => String(t.id) === id) ?? null;
  }

  async function startTransfer(target: PlayTarget, hash: string): Promise<ResolveResult> {
    if (!(await budget.take())) {
      return failure(
        `Premiumize uncached-add limit reached (${PREMIUMIZE_UNCACHED_ADDS_PER_HOUR}/hour for this account)`,
        "uncached_limit",
      );
    }
    // never retried: a second POST would start a second transfer
    const created = await call<PmEnvelope & { id?: string | number }>("/transfer/create", {
      form: [["src", magnetFor(hash, target.title)]],
    });
    if (created.id == null || created.id === "") {
      return failure("Premiumize did not accept the magnet", "provider");
    }
    const id = String(created.id);
    await transfers.put(await transferKey(hash), id, PREMIUMIZE_TRANSFER_TTL_SECONDS);
    return { status: "downloading", progress: null, queued: true, added: id };
  }

  async function resolveFresh(target: PlayTarget): Promise<ResolveResult> {
    const hash = target.infoHash.toLowerCase();
    const [cached] = await checkChunk([hash]);
    if (cached) return playCached(target, hash);

    const transfer = await knownTransfer(hash);
    if (transfer) {
      if (transfer.status === "error") {
        const why = transfer.message
          ? `: ${redactSecrets(transfer.message, [key]).slice(0, 160)}`
          : "";
        return failure(`Premiumize could not download this torrent${why}`, "failed");
      }
      if (transfer.status === "finished" || transfer.status === "seeding") {
        // finished but not yet in the cache answer: directdl serves it all the same
        return playCached(target, hash);
      }
      const p = transfer.progress;
      return {
        status: "downloading",
        progress: typeof p === "number" ? Math.round(p * 100) : null,
      };
    }
    if (!target.allowUncached) return failure("Not cached on Premiumize", "not_cached");
    return startTransfer(target, hash);
  }

  return {
    id: "premiumize",

    async checkAvailability(hashes) {
      const valid = [...new Set(hashes.map((h) => h.toLowerCase()))].filter(isInfoHash);
      const byLower =
        valid.length > 0 ? await availability(valid) : new Map<string, Availability>();
      const out = new Map<string, Availability>();
      for (const h of hashes) out.set(h, byLower.get(h.toLowerCase()) ?? { cached: null });
      return out;
    },

    async resolve(target) {
      if (!isInfoHash(target.infoHash.toLowerCase())) {
        return failure("Invalid info hash", "failed");
      }
      const memo = await links.get(target);
      if (memo) return { status: "ok", url: memo.url, filename: memo.filename };
      try {
        return await resolveFresh(target);
      } catch (err) {
        return errorResult(toDebridError("premiumize", err, key, detail));
      }
    },

    async test() {
      try {
        const account = await call<PmAccount>("/account/info");
        const until = premiumUntil(account, now());
        return until
          ? { ok: true, detail: `premium, expires ${until.toISOString().slice(0, 10)}` }
          : { ok: false, detail: "free account (premium required)" };
      } catch (err) {
        return { ok: false, detail: toDebridError("premiumize", err, key, detail).message };
      }
    },
  };
}
