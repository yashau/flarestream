/**
 * The pipeline's source stage: load the sources for this addon, run them all over one
 * connection pool, merge + dedupe, and turn failures into redacted warnings. A failing
 * source never fails the search; with no usable source the result is simply empty.
 *
 * startSourceSearch also lets the caller read what the finished sources found while the
 * others still run (the stream route's deadline, search-run.ts).
 */
import type { DebridProviderId } from "@shared/api.ts";
import type {
  EngineApi,
  IntegrationFactories,
  MediaMeta,
  MediaRequest,
  RankHints,
  SourceResult,
} from "../core/types.ts";
import type { Repo } from "../db/repo.ts";
import type { SourceRecord } from "../db/source-store.ts";
import { redact, type AppEnv } from "../lib/env.ts";
import { MAX_OUTBOUND_CONNECTIONS } from "../lib/http.ts";
import type { SearchTimings } from "../timings.ts";
import { buildSourceContext } from "./context.ts";
import { resolveRankHints } from "./hints.ts";
import { loadSources } from "./load.ts";
import { createConnectionPool } from "./pool.ts";
import type { PreparedSources } from "./prepare.ts";
import { startSources, type RunningSources, type SourceRun } from "./run.ts";
import { titleScore } from "./same-release.ts";

/** how many recognised fields a release name carries (same-release.ts) */
export { titleScore };

export interface SourcesStage {
  results: SourceResult[];
  runs: SourceRun[];
  warnings: string[];
  /** ranking hints gathered alongside the search ({} when none) */
  hints: RankHints;
  /** every info hash in the playing account's debrid library (empty without that source) */
  libraryHashes: ReadonlySet<string>;
}

export interface SourceSearchOptions {
  env: AppEnv;
  integrations: IntegrationFactories;
  parse: EngineApi["parseRelease"];
  repo: Repo | null;
  account: { provider: DebridProviderId; apiKey: string };
  selection: string[] | undefined;
  meta: MediaMeta;
  req: MediaRequest;
  signal?: AbortSignal;
  budgetMs: number;
  now: () => number;
  /** cached source answers older than this are searched again (freshness.ts) */
  resultsMaxAgeS?: number;
  /** the configured sources, when already being read (default: read them here) */
  records?: Promise<SourceRecord[] | null>;
  /** the built-in sources, already started (prepare.ts): reused instead of created again */
  prepared?: PreparedSources | null;
  /** the preview's stage timings */
  timings?: SearchTimings;
}

/** A source search under way. */
export interface SourceSearch {
  /** every source done */
  done: Promise<SourcesStage>;
  /** what the finished sources found so far (hints only once they are in) */
  snapshot(): SourcesStage & { pending: string[] };
  /** settles when a source finishes with results, or when none is left running */
  nextResults(): Promise<void>;
}

/** reads the configured sources; null when that fails (the built-in ones still run) */
export function readSourceRecords(repo: Repo | null): Promise<SourceRecord[] | null> {
  return repo ? repo.listSources().catch(() => null) : Promise.resolve(null);
}

export function searchAllSources(opts: SourceSearchOptions): Promise<SourcesStage> {
  return startSourceSearch(opts).done;
}

export function startSourceSearch(opts: SourceSearchOptions): SourceSearch {
  const { env, repo, timings } = opts;
  const warnings: string[] = [];
  let running: RunningSources | null = null;
  let secrets: string[] = [opts.account.apiKey];
  let hints: RankHints = {};
  let libraryHashes: ReadonlySet<string> = new Set();
  let started: () => void = () => {};
  const startedP = new Promise<void>((resolve) => {
    started = resolve;
  });

  const redactRuns = (runs: SourceRun[]) =>
    runs.map((r) => ({ ...r, error: r.error ? redact(r.error, env, secrets) : null }));
  const runWarnings = (runs: SourceRun[]) =>
    runs.flatMap((run) =>
      run.error ? [redact(`${run.label} search failed: ${run.error}`, env, secrets)] : [],
    );

  const done = (async (): Promise<SourcesStage> => {
    try {
      const listed = timings?.start("sources:list");
      const records = await (opts.records ?? readSourceRecords(repo));
      if (repo && records === null) {
        warnings.push("could not read the configured sources; using the built-in ones");
      }
      const loaded = await loadSources({
        env,
        integrations: opts.integrations,
        records,
        selection: opts.selection,
        learned: repo !== null,
        // every addon searches its own account's library (built in, always on)
        library: true,
      });
      listed?.(`${loaded.sources.length} sources`);
      warnings.push(...loaded.warnings);
      if (loaded.sources.length === 0) {
        warnings.push("No torrent sources are configured");
        return { results: [], runs: [], warnings, hints: {}, libraryHashes };
      }
      secrets = [
        opts.account.apiKey,
        ...loaded.sources.map((s) => s.spec.secret ?? "").filter(Boolean),
      ];

      const prepared = opts.prepared ?? null;
      const pool = prepared?.pool ?? createConnectionPool(MAX_OUTBOUND_CONNECTIONS);
      const ctx = buildSourceContext({
        env,
        pool,
        repo,
        debrid: opts.account,
        now: opts.now,
        resultsMaxAgeS: opts.resultsMaxAgeS,
      });
      // the built-ins started at the request's arrival (prepare.ts) fill the same hash set
      if (prepared?.ctx.libraryHashes) ctx.libraryHashes = prepared.ctx.libraryHashes;
      libraryHashes = ctx.libraryHashes ?? libraryHashes;
      running = startSources({
        sources: loaded.sources.map((s) => {
          const provider = prepared?.providers.get(s.spec.id);
          return provider ? { ...s, create: () => provider } : s;
        }),
        ctx,
        meta: opts.meta,
        req: opts.req,
        signal: opts.signal,
        budgetMs: opts.budgetMs,
        score: (title) => titleScore(opts.parse(title)),
        pool,
        now: opts.now,
        track: timings
          ? ({ run, startedAt, queuedMs }) =>
              timings.add(
                `source:${run.label}`,
                startedAt,
                startedAt + run.ms,
                `${run.count} results${queuedMs ? `, queued ${queuedMs} ms` : ""}${run.error ? ", failed" : ""}`,
              )
          : undefined,
      });
      started();
      const endHints = timings?.start("hints");
      const [{ results, runs }, gotHints] = await Promise.all([
        running.settled,
        resolveRankHints({ sources: loaded.sources, ctx, meta: opts.meta, req: opts.req }).then(
          (h) => {
            hints = h;
            endHints?.();
            return h;
          },
        ),
      ]);
      return {
        results,
        runs: redactRuns(runs),
        warnings: [...warnings, ...runWarnings(runs)],
        hints: gotHints,
        libraryHashes,
      };
    } finally {
      started();
    }
  })();

  return {
    done,
    snapshot() {
      const snap = running?.snapshot() ?? { results: [], runs: [], pending: [] };
      return {
        results: snap.results,
        runs: redactRuns(snap.runs),
        warnings: [...warnings, ...runWarnings(snap.runs)],
        hints,
        libraryHashes,
        pending: snap.pending,
      };
    },
    async nextResults() {
      await Promise.race([startedP.then(() => running?.nextResults()), done.then(() => {})]);
    },
  };
}
