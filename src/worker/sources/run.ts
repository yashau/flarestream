/**
 * Runs every loaded source of one search in parallel over one connection pool, each with
 * its own time limit inside the overall budget, then merges the results across sources
 * (merge.ts). A failing or slow source only costs its own results.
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
import type { LoadedSource } from "./load.ts";
import { mergeSourceResults, type TitleScore } from "./merge.ts";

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
  constructor(ms: number) {
    super(`no answer within ${ms} ms`);
  }
}

/** settles at the deadline even when a source ignores its AbortSignal */
function withDeadline<T>(work: Promise<T>, ms: number, controller: AbortController): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new SourceTimeout(ms));
    }, ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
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
  now?: () => number;
}): Promise<SourcesOutcome> {
  const now = opts.now ?? Date.now;
  const runs = await Promise.all(
    opts.sources.map(async (s): Promise<{ run: SourceRun; results: SourceResult[] }> => {
      const started = now();
      const limit = Math.min(s.timeoutMs, opts.budgetMs);
      const controller = new AbortController();
      const signal = opts.signal
        ? AbortSignal.any([opts.signal, controller.signal])
        : controller.signal;
      try {
        const work = Promise.resolve().then(() =>
          s.create(opts.ctx).search(opts.meta, opts.req, signal),
        );
        const results = await withDeadline(work, limit, controller);
        return {
          run: {
            id: s.spec.id,
            label: s.label,
            count: results.length,
            ms: now() - started,
            error: null,
          },
          results,
        };
      } catch (err) {
        return {
          run: {
            id: s.spec.id,
            label: s.label,
            count: 0,
            ms: now() - started,
            error: errorMessage(err),
            ...(err instanceof DebridError ? { code: err.code } : {}),
          },
          results: [],
        };
      }
    }),
  );
  const results = mergeSourceResults(
    runs.map((r, i) => ({ source: opts.sources[i]?.spec.name ?? r.run.label, results: r.results })),
    opts.score,
  );
  return { results, runs: runs.map((r) => r.run) };
}

/** "learned 12, zilean:Zilean 30, torznab:Jackett failed" */
export function sourceSummary(runs: SourceRun[]): string {
  return runs.map((r) => (r.error ? `${r.label} failed` : `${r.label} ${r.count}`)).join(", ");
}
