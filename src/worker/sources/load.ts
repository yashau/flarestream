/**
 * Which sources one search uses: the built-in learned database (always, first), the
 * Prowlarr from Worker secrets (when configured) and every enabled D1 source, narrowed to
 * the addon's FilterProfile.sources when it names any. Secrets are decrypted here, for
 * this search only, and never logged.
 */
import {
  ENV_PROWLARR_SOURCE_ID,
  LEARNED_SOURCE_ID,
  SOURCE_TIMEOUT_DEFAULT_MS,
  type Source,
  type SourceLastTest,
} from "@shared/sources.ts";
import type {
  IntegrationFactories,
  SourceContext,
  SourceProvider,
  SourceSpec,
} from "../core/types.ts";
import type { SourceRecord } from "../db/source-store.ts";
import { decryptSecret } from "../lib/crypto.ts";
import { prowlarrConfig, type AppEnv } from "../lib/env.ts";
import { LEARNED_ORIGIN } from "./learned.ts";

export interface LoadedSource {
  spec: SourceSpec;
  /** short label for warnings / counts: "learned", "Prowlarr", "torznab:Jackett" */
  label: string;
  /** per-source time limit inside the overall search budget */
  timeoutMs: number;
  create(ctx: SourceContext): SourceProvider;
}

/** the Prowlarr from Worker secrets keeps its old name in messages */
export const ENV_PROWLARR_NAME = "Prowlarr";
/** display name of the built-in learned source (its short label stays "learned") */
export const LEARNED_SOURCE_NAME = "Learned hashes";

export function sourceLabel(spec: Pick<SourceSpec, "id" | "kind" | "name">): string {
  if (spec.kind === "learned") return LEARNED_ORIGIN;
  if (spec.id === ENV_PROWLARR_SOURCE_ID) return ENV_PROWLARR_NAME;
  return `${spec.kind}:${spec.name}`;
}

const LEARNED_SPEC: SourceSpec = {
  id: LEARNED_SOURCE_ID,
  kind: "learned",
  name: LEARNED_SOURCE_NAME,
  config: {},
  secret: null,
};

function timeoutOf(config: Record<string, unknown>): number {
  const t = config.timeoutMs;
  return typeof t === "number" && t > 0 ? t : SOURCE_TIMEOUT_DEFAULT_MS;
}

export interface SourceLoad {
  sources: LoadedSource[];
  /** redacted problems (e.g. a secret that no longer decrypts) */
  warnings: string[];
}

export async function loadSources(opts: {
  env: AppEnv;
  integrations: IntegrationFactories;
  /** D1 sources; null = only the implicit ones */
  records: SourceRecord[] | null;
  /** FilterProfile.sources; undefined = all enabled */
  selection?: string[];
  /** include the learned source (needs the repo) */
  learned: boolean;
}): Promise<SourceLoad> {
  const { env, integrations } = opts;
  const out: LoadedSource[] = [];
  const warnings: string[] = [];
  const pick = (id: string) => !opts.selection || opts.selection.includes(id);
  const registered = (spec: SourceSpec): LoadedSource => ({
    spec,
    label: sourceLabel(spec),
    timeoutMs: timeoutOf(spec.config),
    create: (ctx) => integrations.createSource(spec, ctx),
  });

  if (opts.learned) out.push(registered(LEARNED_SPEC));

  const prowlarr = prowlarrConfig(env);
  if (prowlarr && pick(ENV_PROWLARR_SOURCE_ID)) {
    const spec: SourceSpec = {
      id: ENV_PROWLARR_SOURCE_ID,
      kind: "prowlarr",
      name: ENV_PROWLARR_NAME,
      config: { url: prowlarr.url },
      secret: null,
    };
    out.push({
      spec,
      label: sourceLabel(spec),
      timeoutMs: SOURCE_TIMEOUT_DEFAULT_MS,
      create: (ctx) =>
        integrations.createProwlarrSource(prowlarr, { id: spec.id, fetch: ctx.fetch }),
    });
  }

  for (const rec of opts.records ?? []) {
    if (!rec.enabled || !pick(rec.id) || rec.kind === "learned") continue;
    let secret: string | null = null;
    if (rec.secretEnc) {
      try {
        secret = await decryptSecret(rec.secretEnc, env.ENCRYPTION_KEY);
      } catch {
        warnings.push(`${sourceLabel(rec)}: its secret could not be decrypted (re-enter it)`);
        continue;
      }
    }
    out.push(
      registered({ id: rec.id, kind: rec.kind, name: rec.name, config: rec.config, secret }),
    );
  }
  return { sources: out, warnings };
}

/** The admin list: implicit sources first (read-only), then the stored ones. */
export function sourceDtos(
  env: AppEnv,
  records: SourceRecord[],
  /** last tests of the implicit sources (they have no D1 row), by id */
  implicitTests: Record<string, SourceLastTest | null> = {},
): Source[] {
  const implicit: Source[] = [
    {
      id: LEARNED_SOURCE_ID,
      kind: "learned",
      name: LEARNED_SOURCE_NAME,
      enabled: true,
      position: -2,
      config: {},
      keyHint: null,
      hasSecret: false,
      origin: "builtin",
      readOnly: true,
      createdAt: null,
      updatedAt: null,
      lastTest: null,
    },
  ];
  const prowlarr = prowlarrConfig(env);
  if (prowlarr) {
    implicit.push({
      id: ENV_PROWLARR_SOURCE_ID,
      kind: "prowlarr",
      name: `${ENV_PROWLARR_NAME} (from Worker secrets)`,
      enabled: true,
      position: -1,
      config: { url: prowlarr.url },
      keyHint: prowlarr.apiKey.slice(-4),
      hasSecret: true,
      origin: "env",
      readOnly: true,
      createdAt: null,
      updatedAt: null,
      lastTest: null,
    });
  }
  for (const s of implicit) s.lastTest = implicitTests[s.id] ?? null;
  return [...implicit, ...records.map(sourceDto)];
}

export function sourceDto(r: SourceRecord): Source {
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    enabled: r.enabled,
    position: r.position,
    config: r.config,
    keyHint: r.keyHint,
    hasSecret: r.secretEnc !== null,
    origin: "db",
    readOnly: false,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    lastTest: r.lastTest ?? null,
  };
}
