/**
 * The one place a SourceContext is built (pipeline search and the admin source test), so a
 * context field added by a later source kind is a one-line change here.
 */
import type { SourceContext } from "../core/types.ts";
import type { Repo } from "../db/repo.ts";
import type { AppEnv } from "../lib/env.ts";
import { createHashlistLookup } from "./dmm/source.ts";
import { createLearnedLookup } from "./learned.ts";
import { pooledCache, type ConnectionPool } from "./pool.ts";

export function buildSourceContext(opts: {
  env: AppEnv;
  pool: ConnectionPool;
  repo: Repo | null;
  debrid: SourceContext["debrid"];
  now: () => number;
  /** cached source answers older than this are not used (freshness.ts); absent: TTL only */
  resultsMaxAgeS?: number;
}): SourceContext {
  return {
    fetch: opts.pool.fetch,
    cache: pooledCache(opts.env.CACHE, opts.pool, undefined, {
      now: opts.now,
      resultsMaxAgeS: opts.resultsMaxAgeS,
    }),
    debrid: opts.debrid,
    learned: opts.repo
      ? createLearnedLookup(
          opts.repo,
          opts.debrid ? { provider: opts.debrid.provider, now: opts.now } : null,
        )
      : null,
    now: opts.now,
    hashlists: createHashlistLookup(opts.env.DB),
    libraryHashes: new Set(),
  };
}
