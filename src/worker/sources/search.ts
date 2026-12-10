/**
 * The pipeline's source stage: load the sources for this addon, run them all over one
 * connection pool, merge + dedupe, and turn failures into redacted warnings. A failing
 * source never fails the search; with no usable source the result is simply empty.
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
import { redact, type AppEnv } from "../lib/env.ts";
import { MAX_OUTBOUND_CONNECTIONS } from "../lib/http.ts";
import { buildSourceContext } from "./context.ts";
import { resolveRankHints } from "./hints.ts";
import { loadSources } from "./load.ts";
import { createConnectionPool } from "./pool.ts";
import { runSources, type SourceRun } from "./run.ts";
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

export async function searchAllSources(opts: {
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
}): Promise<SourcesStage> {
  const { env, repo } = opts;
  const warnings: string[] = [];
  let records = null;
  if (repo) {
    try {
      records = await repo.listSources();
    } catch {
      warnings.push("could not read the configured sources; using the built-in ones");
    }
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
  warnings.push(...loaded.warnings);
  if (loaded.sources.length === 0) {
    warnings.push("No torrent sources are configured");
    return { results: [], runs: [], warnings, hints: {}, libraryHashes: new Set() };
  }

  const pool = createConnectionPool(MAX_OUTBOUND_CONNECTIONS);
  const ctx = buildSourceContext({
    env,
    pool,
    repo,
    debrid: opts.account,
    now: opts.now,
    resultsMaxAgeS: opts.resultsMaxAgeS,
  });
  const [{ results, runs }, hints] = await Promise.all([
    runSources({
      sources: loaded.sources,
      ctx,
      meta: opts.meta,
      req: opts.req,
      signal: opts.signal,
      budgetMs: opts.budgetMs,
      score: (title) => titleScore(opts.parse(title)),
      pool,
      now: opts.now,
    }),
    resolveRankHints({ sources: loaded.sources, ctx, meta: opts.meta, req: opts.req }),
  ]);
  const secrets = [
    opts.account.apiKey,
    ...loaded.sources.map((s) => s.spec.secret ?? "").filter(Boolean),
  ];
  for (const run of runs) {
    if (run.error) warnings.push(redact(`${run.label} search failed: ${run.error}`, env, secrets));
  }
  return {
    results,
    runs: runs.map((r) => ({ ...r, error: r.error ? redact(r.error, env, secrets) : null })),
    warnings,
    hints,
    libraryHashes: ctx.libraryHashes ?? new Set(),
  };
}
