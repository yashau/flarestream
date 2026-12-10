/**
 * Warm-up after a deploy. Every cache lives for one deploy (lib/deploy-cache.ts), so a new
 * deploy starts without the derived data that takes longer to build than a request waits for.
 * Today that is the anime id index (anime/ids.ts: a ~2 MB dataset download, parsed into KV
 * buckets); until it is there, anime title pages come out partial. Other per-deploy caches
 * fill from one quick call on first use (a TVDB login, a TMDB answer) and are left to it.
 *
 * Run from three places, all idempotent (anime/ids.ts warm(): one KV read when the index is
 * there, one build at a time):
 * - POST /api/warmup (routes/admin-warmup.ts), which the deploy script calls after a deploy;
 * - the first request a new deploy version sees in each isolate, in the background (app.ts);
 * - every cron event (scheduled.ts), as a fallback.
 */
import { animeIdIndex } from "./anime/index.ts";
import { errorMessage, redact, type AppEnv } from "./lib/env.ts";

/** "fresh" already there; "built" built now; "busy" another isolate is building it */
export type WarmStatus = "fresh" | "built" | "busy" | "failed";

export interface WarmItem {
  name: string;
  status: WarmStatus;
  ms: number;
  /** why it failed (redacted) */
  error?: string;
}

/** Warms everything below for the env's deploy version (env must be deploy-scoped). */
export type Warmup = (env: AppEnv) => Promise<WarmItem[]>;

interface WarmTask {
  name: string;
  run(env: AppEnv): Promise<Exclude<WarmStatus, "failed">>;
}

export const WARM_TASKS: readonly WarmTask[] = [
  { name: "anime-ids", run: (env) => animeIdIndex(env.CACHE).warm() },
];

/** Runs the warm-up tasks side by side; a failing task is reported, never thrown. */
export function createWarmup(
  tasks: readonly WarmTask[] = WARM_TASKS,
  now: () => number = Date.now,
): Warmup {
  return (env) =>
    Promise.all(
      tasks.map(async (task): Promise<WarmItem> => {
        const start = now();
        try {
          const status = await task.run(env);
          return { name: task.name, status, ms: now() - start };
        } catch (err) {
          const error = redact(errorMessage(err), env);
          console.error(`warm-up ${task.name} failed:`, error);
          return { name: task.name, status: "failed", ms: now() - start, error };
        }
      }),
    );
}

export const runWarmup: Warmup = createWarmup();
