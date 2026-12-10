/**
 * Admin API: GET /api/diagnostics/providers[?only=<name>[,<name>…]] runs the provider checks
 * (diagnostics/) from inside the Worker and returns a ProvidersReport. Read-only: nothing is
 * cached or written, and the report never holds a key, token or configured URL.
 */
import { Hono } from "hono";
import type { ProvidersReport } from "@shared/diagnostics.ts";
import type { HonoEnv } from "../lib/env.ts";
import { buildProbes } from "../diagnostics/index.ts";
import { runProbes } from "../diagnostics/probe.ts";
import { apiError, isoNow, type ServerCtx } from "./context.ts";

export function diagnosticsRoutes(sc: ServerCtx, opts: { fetch?: typeof fetch } = {}) {
  const r = new Hono<HonoEnv>();

  r.get("/providers", async (c) => {
    const repo = sc.repo(c.env);
    const [accounts, sources] = await Promise.all([repo.listAccounts(), repo.listSources()]);
    const all = await buildProbes({
      env: c.env,
      integrations: sc.deps.integrations,
      accounts,
      sources,
      nowMs: sc.now(),
    });
    const only = (c.req.query("only") ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const unknown = only.filter((n) => !all.some((p) => p.name === n));
    if (unknown.length > 0) {
      return apiError(
        c,
        400,
        `unknown provider ${unknown.join(", ")}; known: ${all.map((p) => p.name).join(", ")}`,
      );
    }
    const probes = only.length > 0 ? all.filter((p) => only.includes(p.name)) : all;
    const run = await runProbes(probes, { now: () => sc.now(), fetch: opts.fetch });
    const body: ProvidersReport = {
      checkedAt: isoNow(sc),
      subrequests: run.subrequests,
      checks: run.checks,
    };
    return c.json(body);
  });

  return r;
}
