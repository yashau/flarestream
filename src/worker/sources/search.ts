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
  ParsedRelease,
  SourceResult,
} from "../core/types.ts";
import type { Repo } from "../db/repo.ts";
import { redact, type AppEnv } from "../lib/env.ts";
import { MAX_OUTBOUND_CONNECTIONS } from "../lib/http.ts";
import { createLearnedLookup } from "./learned.ts";
import { loadSources } from "./load.ts";
import { createConnectionPool, pooledCache } from "./pool.ts";
import { runSources, type SourceRun } from "./run.ts";

export interface SourcesStage {
  results: SourceResult[];
  runs: SourceRun[];
  warnings: string[];
}

/** how many recognised fields a release name carries (picks the best title of duplicates) */
export function titleScore(p: ParsedRelease): number {
  return (
    (p.resolution !== "unknown" ? 1 : 0) +
    (p.source !== "unknown" ? 1 : 0) +
    (p.codec !== "unknown" ? 1 : 0) +
    (p.group ? 1 : 0) +
    p.visual.length +
    p.audio.length +
    (p.year !== null ? 1 : 0)
  );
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
  });
  warnings.push(...loaded.warnings);
  if (loaded.sources.length === 0) {
    warnings.push("No torrent sources are configured");
    return { results: [], runs: [], warnings };
  }

  const pool = createConnectionPool(MAX_OUTBOUND_CONNECTIONS);
  const { results, runs } = await runSources({
    sources: loaded.sources,
    ctx: {
      fetch: pool.fetch,
      cache: pooledCache(env.CACHE, pool),
      debrid: opts.account,
      learned: repo ? createLearnedLookup(repo) : null,
      now: opts.now,
    },
    meta: opts.meta,
    req: opts.req,
    signal: opts.signal,
    budgetMs: opts.budgetMs,
    score: (title) => titleScore(opts.parse(title)),
    now: opts.now,
  });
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
  };
}
