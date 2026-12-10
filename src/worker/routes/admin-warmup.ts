/**
 * Admin API: POST /api/warmup builds the per-deploy caches that are too slow to build inside a
 * request (warmup.ts) for the deployed version, and says what it built and how long it took.
 * The deploy script calls it right after a deploy. Idempotent: a second call finds the caches
 * fresh, or a build in flight. A warm-up that outlasts WARMUP_WAIT_MS keeps running after the
 * response (waitUntil), which then says "started".
 */
import { Hono } from "hono";
import { deployVersion, type HonoEnv } from "../lib/env.ts";
import type { WarmItem } from "../warmup.ts";
import type { ServerCtx } from "./context.ts";

/** how long the response waits for the warm-up before answering "started" */
export const WARMUP_WAIT_MS = 25_000;

export interface WarmupReport {
  /** the deploy version warmed */
  version: string;
  /** "done": every item below finished; "started": still running in the background */
  status: "done" | "started";
  ms: number;
  items: WarmItem[];
}

/** the value of `p` if it settles within `ms`, else null (p keeps running) */
async function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}

export function warmupRoutes(sc: ServerCtx, opts: { waitMs?: number } = {}) {
  const r = new Hono<HonoEnv>();

  r.post("/", async (c) => {
    const start = sc.now();
    const warmup = sc.deps.warmup;
    const work = warmup ? warmup(c.env) : Promise.resolve([]);
    try {
      c.executionCtx.waitUntil(work);
    } catch {
      // no ExecutionContext (some test harnesses): the response waits as long as it can
    }
    const items = await within(work, opts.waitMs ?? WARMUP_WAIT_MS);
    const body: WarmupReport = {
      version: deployVersion(c.env),
      status: items ? "done" : "started",
      ms: sc.now() - start,
      items: items ?? [],
    };
    return c.json(body);
  });

  return r;
}
