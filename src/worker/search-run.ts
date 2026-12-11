/**
 * One search, steps 1-2 (meta, sources) and the passes over what they found (pipeline.ts
 * finishPass runs steps 3-7 of a pass).
 *
 * Without a deadline there is one pass, after every source is done: `early` and `full` are
 * the same pool.
 *
 * With the stream route's deadline (deadline.ts) the answer must be ready by `dueAt`:
 * - the configured sources are read while the meta resolves, and the built-in learned and
 *   library sources start their lookups at once from the request's id (sources/prepare.ts);
 * - the cache check's time is estimated from recent checks (check-estimate.ts); the latest
 *   start of the check follows from it, and the cut comes HASH_SHARE_MS before that;
 * - each time a source brings results before the cut, they are looked at (pipeline.ts
 *   lookEarly): the first time, the hashes the check would take go to it at once; and when
 *   what is known to play at once already fills the addon's caps, the sources are cut there;
 * - sources still running at the cut are left to finish: the early pass ranks what the
 *   finished ones found (when none found anything: waiting while a fast check could answer),
 *   using every check answer in by the deadline;
 * - an early pass that saw every source and every check answer is the full pool; otherwise it
 *   is served as partial and the full pass runs after it (the caller keeps it alive with
 *   waitUntil and stores it), reusing every cache-check answer the early pass got or still
 *   awaits (one request per hash per search).
 */
import {
  CHECK_ESTIMATE_MIN_MS,
  checkEstimateMs,
  readCheckTime,
  saveCheckTime,
  type CheckTimeEntry,
} from "./check-estimate.ts";
import type { Availability, Candidate, DebridProvider, MediaMeta } from "./core/types.ts";
import { checkStartBy, HASH_SHARE_MS, RANK_MARGIN_MS, SERVE_MARGIN_MS, until } from "./deadline.ts";
import type { SearchExplain } from "./explain.ts";
import { FRESHNESS, freshnessOf } from "./freshness.ts";
import { errorMessage, metaConfig, redact } from "./lib/env.ts";
import type { SearchInput } from "./pipeline.ts";
import { freshAfter, learnedEntries } from "./sources/learned.ts";
import { prepareSources, type PreparedSources } from "./sources/prepare.ts";
import {
  readSourceRecords,
  startSourceSearch,
  type SourceSearch,
  type SourcesStage,
} from "./sources/search.ts";
import type { StreamPool } from "./stream-pool.ts";

/** time budget for searching every source */
export const SEARCH_BUDGET_MS = 9_000;

/** What the cache check answered for some hashes. */
export interface CheckAnswer {
  answers: Map<string, Availability>;
  /** every hash was answered (false: `by` came first) */
  complete: boolean;
}

/** The debrid cache check of one search: every hash is asked at most once. */
export interface CacheCheck {
  /**
   * The availability of `hashes` (answers already got or awaited are reused). With `by`
   * (clock ms): what is answered by then, the rest left out.
   */
  ask(hashes: string[], by?: number | null): Promise<CheckAnswer>;
  /** how many of `hashes` were never asked */
  unknown(hashes: string[]): number;
}

/** One pass over the sources' results (pipeline.ts finishPass). */
export interface Pass {
  name: "early" | "full";
  meta: MediaMeta;
  stage: SourcesStage;
  /** the pool is due by then (clock ms); null: no deadline */
  dueAt: number | null;
  /** the check answers that count are in by then (default: dueAt - RANK_MARGIN_MS) */
  answerBy?: number;
  /** the estimated time of one cache-check request (check-estimate.ts) */
  checkMs?: number;
  check: CacheCheck;
  /** false when `stage` lacks sources still running */
  complete: boolean;
  explain?: SearchExplain;
}

export interface PassResult {
  pool: StreamPool;
  /** every source and every cache check it needed answered: the pool may be stored */
  complete: boolean;
  /** the candidates after the cache check (what the learned database is told) */
  checked: Candidate[];
}

export type FinishPass = (input: SearchInput, pass: Pass) => Promise<PassResult>;

/** What the results found so far say before the cut (pipeline.ts lookEarly). */
export interface EarlyLook {
  /** what is known to play at once fills the addon's caps */
  fills: boolean;
  /** the hashes the check would take first */
  hashes: string[];
}

export type LookEarly = (
  input: SearchInput,
  meta: MediaMeta,
  stage: SourcesStage,
) => Promise<EarlyLook>;

export interface SearchRun {
  /** the complete pool (all sources, all checks): the one to store */
  full: Promise<StreamPool>;
  /** the pool to answer with, by the deadline when there is one */
  early: Promise<EarlyPool>;
}

export interface EarlyPool {
  pool: StreamPool;
  partial: boolean;
  /** answer with it at once (what is known cached fills the caps): no wait for the full pool */
  now?: boolean;
}

/**
 * A CacheCheck over the provider, created on the first question. `timed` hears how long
 * each request took (check-estimate.ts).
 */
export function memoCheck(
  provider: () => DebridProvider,
  now: () => number = Date.now,
  timed?: (ms: number) => void,
): CacheCheck {
  let debrid: DebridProvider | null = null;
  const asked = new Map<string, Promise<Availability | undefined>>();
  return {
    async ask(hashes, by) {
      const missing = [...new Set(hashes.filter((h) => !asked.has(h)))];
      if (missing.length > 0) {
        debrid ??= provider();
        const started = now();
        const answer = debrid.checkAvailability(missing);
        answer.then(() => timed?.(now() - started)).catch(() => {});
        for (const h of missing) {
          // a failure reaches every caller waiting on these hashes (and is not asked again)
          const one = answer.then((m) => m.get(h));
          one.catch(() => {});
          asked.set(h, one);
        }
      }
      const answers = new Map<string, Availability>();
      const all = Promise.all(
        hashes.map(async (h) => {
          const a = await asked.get(h);
          if (a) answers.set(h, a);
        }),
      ).then(() => true);
      if (by === undefined || by === null) return { answers, complete: await all };
      const complete = await until(all, by, now, false);
      return { answers: new Map(answers), complete };
    },
    unknown: (hashes) => new Set(hashes.filter((h) => !asked.has(h))).size,
  };
}

const emptyPool = (meta: MediaMeta | null, warnings: string[]): StreamPool => ({
  meta,
  candidates: [],
  groups: [],
  tiers: [],
  totalFound: 0,
  warnings,
});

interface Begun {
  meta: MediaMeta;
  search: SourceSearch;
  check: CacheCheck;
}

export function startSearch(input: SearchInput, finish: FinishPass, look?: LookEarly): SearchRun {
  const { env, deps, account, req, addon } = input;
  const now = input.now ?? Date.now;
  const timings = input.timings;
  const { engine, integrations } = deps;
  const deadline = input.deadlineAt;

  // 1. metadata, and meanwhile the configured sources, the built-in sources' lookups by the
  // request's id and (by the deadline) the cache check's estimated time
  const records = readSourceRecords(input.repo ?? null);
  const prepared: Promise<PreparedSources | null> =
    deadline === undefined
      ? Promise.resolve(null)
      : prepareSources({
          env,
          integrations,
          repo: input.repo ?? null,
          account,
          req,
          signal: input.signal,
          now,
          timings,
        }).catch(() => null);
  const checkTime: Promise<CheckTimeEntry | null> =
    deadline === undefined ? Promise.resolve(null) : readCheckTime(env.CACHE, account.provider);
  const samples: number[] = [];
  const metaP = (async (): Promise<{ meta: MediaMeta | null; warnings: string[] }> => {
    const end = timings?.start("meta");
    try {
      const meta = await integrations.createMetaProvider(metaConfig(env)).resolve(req);
      end?.(meta ? null : "not found");
      return { meta, warnings: [] };
    } catch (err) {
      end?.("failed");
      const w = redact(`metadata lookup failed: ${errorMessage(err)}`, env, [account.apiKey]);
      return { meta: null, warnings: [w] };
    }
  })();

  // 2. sources: all of them in parallel over one connection pool, merged + deduped by hash
  const begun = Promise.all([metaP, prepared]).then(([{ meta }, ready]): Begun | null => {
    if (!meta) return null;
    const search = startSourceSearch({
      env,
      integrations,
      parse: (t) => engine.parseRelease(t),
      repo: input.repo ?? null,
      account,
      selection: addon.filters.sources,
      meta,
      req,
      signal: input.signal,
      budgetMs: SEARCH_BUDGET_MS,
      now,
      // a title airing now re-reads its sources sooner (freshness.ts)
      resultsMaxAgeS: FRESHNESS[freshnessOf(meta, now())].sourceMaxAgeS,
      records,
      prepared: ready,
      timings,
    });
    const check = memoCheck(
      () =>
        integrations.createDebridProvider(account.provider, account.apiKey, {
          selectFile: (files, target) => engine.selectFile(files, target),
          cache: env.CACHE,
        }),
      now,
      (ms) => samples.push(ms),
    );
    return { meta, search, check };
  });

  const fullPass = async (explain?: SearchExplain): Promise<StreamPool> => {
    const [{ meta, warnings }, b] = await Promise.all([metaP, begun]);
    if (!meta || !b) return emptyPool(null, warnings);
    const stage = await b.search.done;
    const res = await finish(input, {
      name: "full",
      meta,
      stage,
      dueAt: null,
      check: b.check,
      complete: true,
      explain,
    });
    learnFrom(input, res.checked, meta, now);
    return res.pool;
  };
  if (deadline === undefined) {
    const full = fullPass(input.explain);
    return { full, early: full.then((pool) => ({ pool, partial: false })) };
  }

  const dueAt = deadline - SERVE_MARGIN_MS;
  let settleFull: (p: Promise<StreamPool>) => void = () => {};
  const full = new Promise<StreamPool>((resolve) => {
    settleFull = resolve;
  });
  // what this search's checks took refines the estimate (after the response)
  full
    .then(async () => {
      const previous = await checkTime;
      if (samples.length === 0 || !input.background) return;
      input.background(() =>
        saveCheckTime(env.CACHE, account.provider, previous, [...samples], now()),
      );
    })
    .catch(() => {});
  let fullSet = false;
  const setFull = (p: Promise<StreamPool>) => {
    fullSet = true;
    settleFull(p);
  };
  const early = (async () => {
    try {
      const m = await until(metaP, dueAt, now, null);
      if (!m) {
        timings?.add("early/cut", now(), now(), "no meta yet");
        return { pool: emptyPool(null, []), partial: true };
      }
      const b = await begun;
      if (!m.meta || !b) return { pool: emptyPool(null, m.warnings), partial: false };
      // the estimate's KV read started with the request; not in yet: the default
      const checkMs = checkEstimateMs(await until(checkTime, now(), now, null));
      const cut = await cutSources(input, b, look, dueAt, checkMs);
      const res = await finish(input, {
        name: "early",
        meta: m.meta,
        stage: cut.stage,
        dueAt,
        ...(cut.answerBy !== undefined ? { answerBy: cut.answerBy } : {}),
        checkMs,
        check: b.check,
        complete: cut.complete,
        explain: input.explain,
      });
      if (!res.complete) {
        return {
          pool: res.pool,
          partial: true,
          ...(cut.answerBy !== undefined ? { now: true } : {}),
        };
      }
      learnFrom(input, res.checked, m.meta, now);
      setFull(Promise.resolve(res.pool));
      return { pool: res.pool, partial: false };
    } finally {
      if (!fullSet) setFull(fullPass());
    }
  })();
  return { full, early };
}

interface Cut {
  stage: SourcesStage;
  /** every source was done */
  complete: boolean;
  /** set when the caps are filled by what is known: no waiting for the check */
  answerBy?: number;
}

/**
 * Waits for the sources until the cut (or until every one is done), looking at the results
 * each time a source brings some (see the module comment).
 */
async function cutSources(
  input: SearchInput,
  b: Begun,
  look: LookEarly | undefined,
  dueAt: number,
  checkMs: number,
): Promise<Cut> {
  const now = input.now ?? Date.now;
  const timings = input.timings;
  const answerBy = dueAt - RANK_MARGIN_MS;
  const cutAt = checkStartBy(answerBy, checkMs) - HASH_SHARE_MS;
  const lastChance = answerBy - CHECK_ESTIMATE_MIN_MS;
  let done = false;
  void b.search.done.then(() => {
    done = true;
  });
  let seen = 0;
  let prechecked = false;
  /** the results/pending state after which the last wait woke without any change */
  let idleAt: string | null = null;
  const cutHere = (why: string): Cut => {
    const snap = b.search.snapshot();
    timings?.add(
      "early/cut",
      now(),
      now(),
      `${why}; ${snap.results.length} results; still running: ${snap.pending.join(", ") || "none"}; check estimate ${checkMs} ms`,
    );
    return { stage: snap, complete: false };
  };
  for (;;) {
    if (done) return { stage: await b.search.done, complete: true };
    const snap = b.search.snapshot();
    if (look && snap.results.length > seen && now() < cutAt) {
      seen = snap.results.length;
      const seenAt = now();
      const early = await look(input, b.meta, snap);
      if (!prechecked && early.hashes.length > 0) {
        // the hashes known now go to the check at once: answered even if the cut's check is late
        prechecked = true;
        b.check.ask(early.hashes).catch(() => {});
        timings?.add("early/precheck", seenAt, now(), `${early.hashes.length} hashes`);
      }
      if (early.fills) return { ...cutHere("known cached fill the caps"), answerBy: now() };
    }
    if (done) continue;
    // nothing found yet: wait for the first results while a fast check could still answer
    // (what it does not answer by the deadline costs nothing more than not asking)
    const bound = snap.results.length === 0 ? lastChance : cutAt;
    if (now() >= bound) return cutHere(snap.results.length === 0 ? "nothing found" : "sources cut");
    // no source left running but the search not done yet (ranking hints): wait for it alone
    const state = `${snap.results.length}/${snap.pending.length}`;
    const next =
      state === idleAt
        ? b.search.done.then(() => {})
        : Promise.race([b.search.nextResults(), b.search.done.then(() => {})]);
    await until(next, bound, now, null);
    const after = b.search.snapshot();
    idleAt = `${after.results.length}/${after.pending.length}` === state ? state : null;
  }
}

/** writes what this search saw to the learned database after the response (best-effort) */
function learnFrom(
  input: SearchInput,
  candidates: Candidate[],
  meta: MediaMeta,
  now: () => number,
) {
  const { repo, background, account, req } = input;
  if (!repo || !background) return;
  const entries = learnedEntries(candidates, req, meta);
  const cached = candidates.filter((c) => c.cached === true).map((c) => c.infoHash);
  if (entries.length === 0 && cached.length === 0) return;
  const at = new Date(now()).toISOString();
  const fresh = freshAfter(now());
  background(async () => {
    try {
      await repo.learnHashes(entries, at, fresh);
      await repo.markLearnedCached(account.provider, cached, at, fresh);
    } catch {
      // the learned database is an optimisation; a failed write costs nothing else
    }
  });
}
