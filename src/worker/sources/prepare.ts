/**
 * The built-in sources (learned database, debrid library) started at the request's arrival,
 * before the meta resolves (deadline.ts): what they know needs no other source and no cache
 * check, so it must not wait behind the meta, the configured sources' list or the slow
 * sources' connections. Each one's `prepare` reads what the request's id alone allows (the
 * learned rows by id, the account's library listing); the source search (search.ts) then
 * reuses these same providers, connection pool and library hash set.
 */
import type { DebridProviderId } from "@shared/api.ts";
import type {
  IntegrationFactories,
  MediaRequest,
  SourceContext,
  SourceProvider,
} from "../core/types.ts";
import type { Repo } from "../db/repo.ts";
import type { AppEnv } from "../lib/env.ts";
import { MAX_OUTBOUND_CONNECTIONS } from "../lib/http.ts";
import type { SearchTimings } from "../timings.ts";
import { buildSourceContext } from "./context.ts";
import { loadSources } from "./load.ts";
import { createConnectionPool, type ConnectionPool } from "./pool.ts";

export interface PreparedSources {
  /** the search's connection pool (the sources search shares it) */
  pool: ConnectionPool;
  /** the context the built-ins were created with (its libraryHashes is the search's) */
  ctx: SourceContext;
  /** the prepared built-in providers, by source id */
  providers: Map<string, SourceProvider>;
}

export async function prepareSources(opts: {
  env: AppEnv;
  integrations: IntegrationFactories;
  repo: Repo | null;
  account: { provider: DebridProviderId; apiKey: string };
  req: MediaRequest;
  signal?: AbortSignal;
  now: () => number;
  timings?: SearchTimings;
}): Promise<PreparedSources> {
  const pool = createConnectionPool(MAX_OUTBOUND_CONNECTIONS);
  const ctx = buildSourceContext({
    env: opts.env,
    pool,
    repo: opts.repo,
    debrid: opts.account,
    now: opts.now,
  });
  const providers = new Map<string, SourceProvider>();
  const { sources } = await loadSources({
    env: opts.env,
    integrations: opts.integrations,
    records: null,
    learned: opts.repo !== null,
    library: true,
  });
  for (const s of sources) {
    let provider: SourceProvider;
    try {
      provider = s.create(ctx);
    } catch {
      // the source search creates it again and reports the problem
      continue;
    }
    providers.set(s.spec.id, provider);
    const started = opts.now();
    void provider.prepare?.(opts.req, opts.signal).then(() => {
      opts.timings?.add(`prepare:${s.label}`, started, opts.now());
    });
  }
  return { pool, ctx, providers };
}
