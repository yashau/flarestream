/**
 * Which sources one search uses: the built-in learned database (always, first) and every
 * enabled D1 source, narrowed to the addon's FilterProfile.sources when it names any. Secrets are decrypted here, for
 * this search only, and never logged.
 */
import {
  defaultSourceTimeoutMs,
  LEARNED_SOURCE_ID,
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
import type { AppEnv } from "../lib/env.ts";
import { LEARNED_ORIGIN } from "./learned.ts";

export interface LoadedSource {
  spec: SourceSpec;
  /** short label for warnings / counts: "learned", "torznab:Jackett" */
  label: string;
  /** per-source time limit inside the overall search budget */
  timeoutMs: number;
  create(ctx: SourceContext): SourceProvider;
}

/** display name of the built-in learned source (its short label stays "learned") */
export const LEARNED_SOURCE_NAME = "Learned hashes";

export function sourceLabel(spec: Pick<SourceSpec, "kind" | "name">): string {
  if (spec.kind === "learned") return LEARNED_ORIGIN;
  return `${spec.kind}:${spec.name}`;
}

const LEARNED_SPEC: SourceSpec = {
  id: LEARNED_SOURCE_ID,
  kind: "learned",
  name: LEARNED_SOURCE_NAME,
  config: {},
  secret: null,
};

/** the configured timeout, else the kind's default (the search budget still caps it) */
export function sourceTimeoutMs(spec: Pick<SourceSpec, "kind" | "config">): number {
  const t = spec.config.timeoutMs;
  return typeof t === "number" && t > 0 ? t : defaultSourceTimeoutMs(spec.kind);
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
    timeoutMs: sourceTimeoutMs(spec),
    create: (ctx) => integrations.createSource(spec, ctx),
  });

  if (opts.learned) out.push(registered(LEARNED_SPEC));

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
