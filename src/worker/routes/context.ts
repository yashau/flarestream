/**
 * Shared plumbing for the route modules.
 */
import type { Context } from "hono";
import type { ApiError } from "@shared/api.ts";
import type { z } from "zod";
import type { Repo } from "../db/repo.ts";
import type { AppDeps } from "../deps.ts";
import type { EdgeCache } from "../lib/edge-cache.ts";
import { errorMessage, redact, type AppEnv, type HonoEnv } from "../lib/env.ts";

export interface ServerCtx {
  deps: AppDeps;
  repo(env: AppEnv): Repo;
  now(): number;
  /** Cache API (caches.default) scoped to the deployed version (lib/deploy-cache.ts); null when unavailable */
  edgeCache(env: AppEnv): EdgeCache | null;
}

export type C = Context<HonoEnv>;

export function originOf(c: C): string {
  return new URL(c.req.url).origin;
}

export function isoNow(sc: ServerCtx): string {
  return new Date(sc.now()).toISOString();
}

/** Run background work after the response (waitUntil); never throws into the request. */
export function defer(c: C, work: () => Promise<unknown>): void {
  const p = Promise.resolve()
    .then(work)
    .catch((err: unknown) => {
      console.error("background task failed:", redact(errorMessage(err), c.env));
    });
  try {
    c.executionCtx.waitUntil(p);
  } catch {
    // no ExecutionContext (e.g. some test harnesses): the promise still runs
  }
}

export function apiError(c: C, status: 400 | 403 | 404 | 409 | 500 | 502, error: string) {
  const body: ApiError = { error };
  return c.json(body, status);
}

/** Parse + validate a JSON body. Returns the data or a 400 Response. */
export async function parseBody<S extends z.ZodType>(
  c: C,
  schema: S,
): Promise<{ ok: true; data: z.output<S> } | { ok: false; res: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { ok: false, res: apiError(c, 400, "invalid JSON body") };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const body: ApiError = { error: "validation failed", issues: parsed.error.issues };
    return { ok: false, res: c.json(body, 400) };
  }
  return { ok: true, data: parsed.data };
}
