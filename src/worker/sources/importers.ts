/**
 * Background imports some source kinds need (run by the frequent cron, see scheduled.ts).
 * An importer runs only while at least one ENABLED source of its kind exists in D1, so a kind
 * nobody configured stays dormant. One entry per line, sorted by kind.
 */
import type { SourceKind } from "@shared/sources.ts";
import type { Repo } from "../db/repo.ts";
import { errorMessage, redact, type AppEnv } from "../lib/env.ts";
import { importDmm } from "./dmm/ingest.ts";

export interface ImportContext {
  env: AppEnv;
  repo: Repo;
  now: number;
}

export type SourceImporter = (ctx: ImportContext) => Promise<void>;

export const SOURCE_IMPORTERS: Partial<Record<SourceKind, SourceImporter>> = {
  dmm: ({ env }) => importDmm({ db: env.DB, githubToken: env.GITHUB_TOKEN }),
};

/** Runs the importer of every kind with an enabled source; one failing importer never stops the rest. */
export async function runSourceImports(
  ctx: ImportContext,
  importers: Partial<Record<SourceKind, SourceImporter>> = SOURCE_IMPORTERS,
): Promise<SourceKind[]> {
  const enabled = new Set(
    (await ctx.repo.listSources()).filter((s) => s.enabled).map((s) => s.kind),
  );
  const ran: SourceKind[] = [];
  for (const [kind, run] of Object.entries(importers) as [SourceKind, SourceImporter][]) {
    if (!enabled.has(kind)) continue;
    ran.push(kind);
    try {
      await run(ctx);
      console.log(`import: ${kind} done`);
    } catch (err) {
      console.log(redact(`import: ${kind} failed: ${errorMessage(err)}`, ctx.env));
    }
  }
  return ran;
}
