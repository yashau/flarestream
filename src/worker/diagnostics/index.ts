/**
 * Every provider check, in report order: metadata and catalog APIs, public torrent sources,
 * then what the admin stored (TorBox search, debrid accounts, configured sources).
 */
import type { IntegrationFactories } from "../core/types.ts";
import type { AccountRecord } from "../db/repo.ts";
import type { SourceRecord } from "../db/source-store.ts";
import type { AppEnv } from "../lib/env.ts";
import { storedProbes, STORED_PROBE_HOSTS } from "./accounts.ts";
import { apiProbes } from "./apis.ts";
import type { Probe } from "./probe.ts";
import { torrentProbes } from "./torrents.ts";

export async function buildProbes(opts: {
  env: AppEnv;
  integrations: IntegrationFactories;
  accounts: readonly AccountRecord[];
  sources: readonly SourceRecord[];
  nowMs: number;
}): Promise<Probe[]> {
  return [...apiProbes(opts.env, opts.nowMs), ...torrentProbes(), ...(await storedProbes(opts))];
}

/** every public host some check covers (configured sources' own addresses are not listed) */
export function diagnosedHosts(): Set<string> {
  const probes = [...apiProbes({} as AppEnv, 0), ...torrentProbes()];
  return new Set([...probes.flatMap((p) => p.hosts), ...STORED_PROBE_HOSTS]);
}
