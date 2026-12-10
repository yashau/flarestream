/**
 * Checks that need what the admin stored: each debrid account (its provider module's
 * health check: one authenticated account call, plan only, never the key) and every enabled source whose address the admin configured (Torznab, Zilean, Stremio
 * addons, the shared torrent database, mirrors of public sources). A configured source runs
 * its own sample search with no cache; its URL never appears in the report.
 */
import { SOURCE_KIND_INFO, type SourceKind } from "@shared/sources.ts";
import type { IntegrationFactories, SourceContext } from "../core/types.ts";
import type { AccountRecord } from "../db/repo.ts";
import { debridHosts, debridModule } from "../debrid/registry.ts";
import type { SourceRecord } from "../db/source-store.ts";
import { decryptSecret } from "../lib/crypto.ts";
import type { AppEnv } from "../lib/env.ts";
import { HttpError } from "../lib/http.ts";
import { testSample } from "../routes/admin-sources.ts";
import { loadSources } from "../sources/load.ts";
import { BadData, expectMany, Skip, type Probe } from "./probe.ts";

/** hosts the checks here cover (each account check uses its provider module's hosts) */
export const STORED_PROBE_HOSTS: readonly string[] = debridHosts();

/** kinds whose address is always the admin's own (no public default to check instead) */
const CONFIGURED_KINDS: ReadonlySet<SourceKind> = new Set([
  "torznab",
  "zilean",
  "stremio-addon",
  "torrent-db",
]);

type Opened = { account: AccountRecord; key: string | null };

async function open(env: AppEnv, accounts: readonly AccountRecord[]): Promise<Opened[]> {
  return Promise.all(
    accounts.map(async (account) => ({
      account,
      key: await decryptSecret(account.apiKeyEnc, env.ENCRYPTION_KEY).catch(() => null),
    })),
  );
}

function accountProbe({ account, key }: Opened, index: number): Probe {
  const mod = debridModule(account.provider);
  return {
    name: `${account.provider}-${index + 1}`,
    label: `${mod.descriptor.name}: ${account.name}`,
    group: "debrid",
    usedFor: "playing streams (cache checks, adding torrents, download links)",
    hosts: mod.health.hosts,
    key: true,
    async run(ctx) {
      if (!key) throw new Skip("its key could not be decrypted (re-enter it)");
      return mod.health.check(ctx, key);
    },
  };
}

/** whether a stored source points at an address the admin chose */
export function isConfiguredAddress(rec: Pick<SourceRecord, "kind" | "config">): boolean {
  return CONFIGURED_KINDS.has(rec.kind) || typeof rec.config.url === "string";
}

const NO_CACHE: SourceContext["cache"] = {
  get: () => Promise.resolve(null),
  put: () => Promise.resolve(),
};

async function configuredProbes(
  env: AppEnv,
  integrations: IntegrationFactories,
  records: readonly SourceRecord[],
): Promise<Probe[]> {
  const picked = records.filter((r) => r.enabled && isConfiguredAddress(r));
  const loaded = await loadSources({ env, integrations, records: picked, learned: false });
  return picked.map((rec, i): Probe => {
    const source = loaded.sources.find((s) => s.spec.id === rec.id);
    return {
      name: `source-${i + 1}`,
      label: `${rec.name} (${SOURCE_KIND_INFO[rec.kind].label})`,
      group: "configured",
      usedFor: "a configured torrent source",
      hosts: [],
      key: null,
      async run(ctx) {
        if (!source) throw new Skip("its secret could not be decrypted (re-enter it)");
        const provider = source.create({
          fetch: ctx.fetch,
          cache: NO_CACHE,
          debrid: null,
          learned: null,
          hashlists: null,
          now: () => Date.now(),
        });
        const sample = testSample(rec.kind);
        let results;
        try {
          results = await provider.search(sample.meta, sample.req, ctx.signal);
        } catch (err) {
          // its own message may name the configured host: report only the kind of failure
          if (err instanceof HttpError) throw err;
          throw new BadData("the search failed");
        }
        return expectMany(results, "results");
      },
    };
  });
}

export async function storedProbes(opts: {
  env: AppEnv;
  integrations: IntegrationFactories;
  accounts: readonly AccountRecord[];
  sources: readonly SourceRecord[];
}): Promise<Probe[]> {
  const opened = await open(opts.env, opts.accounts);
  return [
    ...opened.map(accountProbe),
    ...(await configuredProbes(opts.env, opts.integrations, opts.sources)),
  ];
}
