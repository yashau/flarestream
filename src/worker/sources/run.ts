/**
 * Runs every loaded source of one search in parallel over one connection pool, each with
 * its own time limit inside the overall budget, then merges the results across sources
 * (merge.ts). A failing or slow source only costs its own results: the search answers by
 * the budget with what the others found. startSources also lets the caller read what the
 * finished sources found while the others still run (the stream route's deadline).
 *
 * Two kinds of source are not asked at all: an anime-only one when the request is not anime
 * (anime-gate.ts; left out of the runs), and one whose site stopped answering in an earlier
 * search (stall.ts; it fails at once, saying so).
 */
import type {
  MediaMeta,
  MediaRequest,
  ResolveErrorCode,
  SourceContext,
  SourceResult,
} from "../core/types.ts";
import { DebridError } from "../debrid/common.ts";
import { errorMessage } from "../lib/env.ts";
import { isAnimeOnlyKind, isAnimeRequest } from "./anime-gate.ts";
import type { LoadedSource } from "./load.ts";
import { mergeSourceResults, type TitleScore } from "./merge.ts";
import type { ConnectionPool, RequestWatch } from "./pool.ts";
import { markStalled, pauseLeftS, readStalls, STALL_PAUSE_S, stallWaitMs } from "./stall.ts";

export interface SourceRun {
  id: string;
  label: string;
  /** results returned (before merging) */
  count: number;
  ms: number;
  /** unredacted message; callers redact before showing or storing it */
  error: string | null;
  /** the debrid account's problem, when the source failed on one (debrid-library.ts) */
  code?: ResolveErrorCode;
}

export interface SourcesOutcome {
  results: SourceResult[];
  runs: SourceRun[];
}

class SourceTimeout extends Error {
  /** a request of the source was out STALL_WAIT_MS without a response */
  readonly stalled: boolean;
  constructor(ms: number, stalled: boolean) {
    super(
      stalled
        ? `no answer within ${ms} ms (its site sent nothing; paused for ${STALL_PAUSE_S} s)`
        : `no answer within ${ms} ms`,
    );
    this.stalled = stalled;
  }
}

/** built-in sources are never paused (no site, or the playing account's own) */
const UNPAUSABLE: ReadonlySet<string> = new Set(["learned", "debrid-library"]);

/** an anime-only source left out of a non-anime search */
const SKIPPED = Symbol("skipped");

/**
 * Settles at the deadline even when a source ignores its AbortSignal. `stalled` is asked at
 * the deadline, before the abort ends the source's requests.
 */
function withDeadline<T>(
  work: Promise<T>,
  ms: number,
  controller: AbortController,
  stalled: () => boolean,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new SourceTimeout(ms, stalled());
      controller.abort();
      reject(err);
    }, ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

/** The source's requests that are out and waiting for their response, and since when. */
function requestClock(now: () => number) {
  const waiting = new Set<{ at: number }>();
  let firstSent: number | null = null;
  const watch: RequestWatch = {
    sent() {
      const entry = { at: now() };
      firstSent ??= entry.at;
      waiting.add(entry);
      return () => waiting.delete(entry);
    },
  };
  const longestWaitMs = () => Math.max(0, ...[...waiting].map((w) => now() - w.at));
  return { watch, longestWaitMs, firstSent: () => firstSent };
}

interface Ran {
  source: LoadedSource;
  run: SourceRun;
  results: SourceResult[];
}

/** One finished source, for the preview's timings (sources/search.ts). */
export interface SourceTiming {
  run: SourceRun;
  /** clock ms it started */
  startedAt: number;
  /** ms before its first request got a connection (null: none went through the pool) */
  queuedMs: number | null;
}

/** Sources still running: what the finished ones found so far. */
export interface RunningSources {
  /** every source done (or past its deadline) */
  settled: Promise<SourcesOutcome>;
  /** the finished sources' results, merged, and the labels of those still running */
  snapshot(): SourcesOutcome & { pending: string[] };
  /** settles when a source finishes with results, or when none is left running */
  nextResults(): Promise<void>;
}

export interface RunSourcesOptions {
  sources: LoadedSource[];
  ctx: SourceContext;
  meta: MediaMeta;
  req: MediaRequest;
  /** the caller's signal (request cancelled) */
  signal?: AbortSignal;
  /** overall budget; each source gets min(its own timeout, this) */
  budgetMs: number;
  score: TitleScore;
  /** the search's pool: tells a site that sends nothing from a request queued for a slot */
  pool?: Pick<ConnectionPool, "watchedFetch">;
  now?: () => number;
  /** told about each source as it finishes (the preview's timings) */
  track?: (t: SourceTiming) => void;
}

export function runSources(opts: RunSourcesOptions): Promise<SourcesOutcome> {
  return startSources(opts).settled;
}

/** Starts every source; what the finished ones found can be read before all are done. */
export function startSources(opts: RunSourcesOptions): RunningSources {
  const now = opts.now ?? Date.now;
  const { ctx, pool } = opts;
  // asked once, only when needed; a failed lookup runs the anime-only sources
  const anime = opts.sources.some((s) => isAnimeOnlyKind(s.spec.kind))
    ? isAnimeRequest(ctx, opts.meta, opts.req).catch(() => true)
    : Promise.resolve(true);
  const pausable = (s: LoadedSource) => !UNPAUSABLE.has(s.spec.kind);
  const stalls = opts.sources.some(pausable) ? readStalls(ctx.cache) : Promise.resolve({});
  const stalledIds: string[] = [];
  const done: Ran[] = [];
  const pending = new Set(opts.sources.map((s) => s.label));
  const waiters: (() => void)[] = [];
  const finished = (s: LoadedSource, r: Ran | null): Ran | null => {
    pending.delete(s.label);
    if (r) done.push(r);
    if ((r !== null && r.results.length > 0) || pending.size === 0) {
      for (const wake of waiters.splice(0)) wake();
    }
    return r;
  };
  const merged = (list: Ran[]) =>
    mergeSourceResults(
      list.map((r) => ({ source: r.source.spec.name, results: r.results })),
      opts.score,
    );

  const all = Promise.all(
    opts.sources.map(async (s): Promise<Ran | null> => {
      const started = now();
      const limit = Math.min(s.timeoutMs, opts.budgetMs);
      const controller = new AbortController();
      const signal = opts.signal
        ? AbortSignal.any([opts.signal, controller.signal])
        : controller.signal;
      const clock = requestClock(now);
      const sourceCtx = pool ? { ...ctx, fetch: pool.watchedFetch(clock.watch) } : ctx;
      const stalled = () =>
        pool !== undefined && pausable(s) && clock.longestWaitMs() >= stallWaitMs(limit);
      const ran = (results: SourceResult[], err: unknown = null): Ran => {
        const run: SourceRun = {
          id: s.spec.id,
          label: s.label,
          count: results.length,
          ms: now() - started,
          error: err === null ? null : errorMessage(err),
          ...(err instanceof DebridError ? { code: err.code } : {}),
        };
        const sent = clock.firstSent();
        opts.track?.({ run, startedAt: started, queuedMs: sent === null ? null : sent - started });
        return { source: s, results, run };
      };
      try {
        const work = (async () => {
          if (isAnimeOnlyKind(s.spec.kind) && !(await anime)) return SKIPPED;
          const left = pausable(s) ? pauseLeftS(await stalls, s.spec.id, now()) : 0;
          if (left > 0) {
            throw new Error(`${s.spec.name}: its site sent nothing lately; paused for ${left} s`);
          }
          return s.create(sourceCtx).search(opts.meta, opts.req, signal);
        })();
        const results = await withDeadline(work, limit, controller, stalled);
        return finished(s, results === SKIPPED ? null : ran(results));
      } catch (err) {
        if (err instanceof SourceTimeout && err.stalled) stalledIds.push(s.spec.id);
        return finished(s, ran([], err));
      }
    }),
  );
  const settled = (async () => {
    const runs = await all;
    await markStalled(ctx.cache, stalledIds, now());
    const ok = runs.filter((r): r is Ran => r !== null);
    return { results: merged(ok), runs: ok.map((r) => r.run) };
  })();
  return {
    settled,
    snapshot: () => ({
      results: merged(done),
      runs: done.map((r) => r.run),
      pending: [...pending],
    }),
    nextResults: () =>
      pending.size === 0 ? Promise.resolve() : new Promise<void>((wake) => waiters.push(wake)),
  };
}

/** "learned 12, zilean:Zilean 30, torznab:Jackett failed" */
export function sourceSummary(runs: SourceRun[]): string {
  return runs.map((r) => (r.error ? `${r.label} failed` : `${r.label} ${r.count}`)).join(", ");
}
