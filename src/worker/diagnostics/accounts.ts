/**
 * Checks that need what the admin stored: each debrid account (an authenticated account
 * call: plan only, never the key), TorBox's search API (with the first TorBox account's key),
 * and every enabled source whose address the admin configured (Torznab, Zilean, Stremio
 * addons, the shared torrent database, mirrors of public sources). A configured source runs
 * its own sample search with no cache; its URL never appears in the report.
 */
import type { DebridProviderId } from "@shared/api.ts";
import { SOURCE_KIND_INFO, type SourceKind } from "@shared/sources.ts";
import type { IntegrationFactories, SourceContext } from "../core/types.ts";
import type { AccountRecord } from "../db/repo.ts";
import type { SourceRecord } from "../db/source-store.ts";
import { decryptSecret } from "../lib/crypto.ts";
import type { AppEnv } from "../lib/env.ts";
import { HttpError } from "../lib/http.ts";
import { testSample } from "../routes/admin-sources.ts";
import { loadSources } from "../sources/load.ts";
import { BadData, expectMany, Skip, type Probe } from "./probe.ts";

export const TORBOX_USER_URL = "https://api.torbox.app/v1/api/user/me";
export const REAL_DEBRID_USER_URL = "https://api.real-debrid.com/rest/1.0/user";
const TORBOX_SEARCH_URL =
  "https://search-api.torbox.app/torrents/imdb:tt0111161?metadata=false&check_cache=false&check_owned=false";
/** hosts the checks here cover (each account check uses one of the first two) */
export const STORED_PROBE_HOSTS: readonly string[] = [
  "api.torbox.app",
  "api.real-debrid.com",
  "search-api.torbox.app",
];
const TORBOX_PLANS: Record<number, string> = { 0: "free", 1: "essential", 2: "pro", 3: "standard" };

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

const PROVIDER_LABEL: Record<DebridProviderId, string> = {
  torbox: "TorBox",
  realdebrid: "Real-Debrid",
};

function accountProbe({ account, key }: Opened, index: number): Probe {
  const torbox = account.provider === "torbox";
  return {
    name: `${account.provider}-${index + 1}`,
    label: `${PROVIDER_LABEL[account.provider]}: ${account.name}`,
    group: "debrid",
    usedFor: "playing streams (cache checks, adding torrents, download links)",
    hosts: [torbox ? "api.torbox.app" : "api.real-debrid.com"],
    key: true,
    async run(ctx) {
      if (!key) throw new Skip("its key could not be decrypted (re-enter it)");
      const headers = { authorization: `Bearer ${key}` };
      if (torbox) {
        const body = await ctx.json<{ success?: unknown; data?: { plan?: unknown } | null }>(
          TORBOX_USER_URL,
          { headers },
        );
        if (body?.success !== true || !body.data) throw new BadData("no account in the answer");
        const plan = typeof body.data.plan === "number" ? TORBOX_PLANS[body.data.plan] : undefined;
        return `${plan ?? "unknown"} plan`;
      }
      const body = await ctx.json<{ type?: unknown }>(REAL_DEBRID_USER_URL, { headers });
      if (typeof body?.type !== "string") throw new BadData("no account in the answer");
      return body.type === "premium" ? "premium" : `${body.type} (premium needed)`;
    },
  };
}

function torboxSearchProbe(opened: readonly Opened[]): Probe {
  const key = opened.find((o) => o.account.provider === "torbox" && o.key)?.key ?? null;
  return {
    name: "torbox-search",
    label: "TorBox search",
    group: "torrents",
    usedFor: "TorBox's torrent index (TorBox search source, usenet search)",
    hosts: ["search-api.torbox.app"],
    key: key !== null,
    async run(ctx) {
      const body = await ctx.json<{ data?: { torrents?: unknown } | null }>(TORBOX_SEARCH_URL, {
        headers: { authorization: `Bearer ${key ?? ""}` },
      });
      return expectMany(body?.data?.torrents, "results");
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
    torboxSearchProbe(opened),
    ...opened.map(accountProbe),
    ...(await configuredProbes(opts.env, opts.integrations, opts.sources)),
  ];
}
