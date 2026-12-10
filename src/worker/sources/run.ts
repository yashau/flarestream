/**
 * Runs every loaded source of one search in parallel over one connection pool, each with
 * its own time limit inside the overall budget, then merges the results across sources
 * (merge.ts). A failing or slow source only costs its own results: the search answers by
 * the budget with what the others found.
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
  const watch: RequestWatch = {
    sent() {
      const entry = { at: now() };
      waiting.add(entry);
      return () => waiting.delete(entry);
    },
  };
  const longestWaitMs = () => Math.max(0, ...[...waiting].map((w) => now() - w.at));
  return { watch, longestWaitMs };
}

interface Ran {
  source: LoadedSource;
  run: SourceRun;
  results: SourceResult[];
}

export async function runSources(opts: {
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
}): Promise<SourcesOutcome> {
  const now = opts.now ?? Date.now;
  const { ctx, pool } = opts;
  // asked once, only when needed; a failed lookup runs the anime-only sources
  const anime = opts.sources.some((s) => isAnimeOnlyKind(s.spec.kind))
    ? isAnimeRequest(ctx, opts.meta, opts.req).catch(() => true)
    : Promise.resolve(true);
  const pausable = (s: LoadedSource) => !UNPAUSABLE.has(s.spec.kind);
  const stalls = opts.sources.some(pausable) ? readStalls(ctx.cache) : Promise.resolve({});
  const stalledIds: string[] = [];

  const runs = await Promise.all(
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
      const ran = (results: SourceResult[], err: unknown = null): Ran => ({
        source: s,
        results,
        run: {
          id: s.spec.id,
          label: s.label,
          count: results.length,
          ms: now() - started,
          error: err === null ? null : errorMessage(err),
          ...(err instanceof DebridError ? { code: err.code } : {}),
        },
      });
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
        return results === SKIPPED ? null : ran(results);
      } catch (err) {
        if (err instanceof SourceTimeout && err.stalled) stalledIds.push(s.spec.id);
        return ran([], err);
      }
    }),
  );
  await markStalled(ctx.cache, stalledIds, now());
  const done = runs.filter((r): r is Ran => r !== null);
  const results = mergeSourceResults(
    done.map((r) => ({ source: r.source.spec.name, results: r.results })),
    opts.score,
  );
  return { results, runs: done.map((r) => r.run) };
}

/** "learned 12, zilean:Zilean 30, torznab:Jackett failed" */
export function sourceSummary(runs: SourceRun[]): string {
  return runs.map((r) => (r.error ? `${r.label} failed` : `${r.label} ${r.count}`)).join(", ");
}
