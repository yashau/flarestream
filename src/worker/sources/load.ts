/**
 * Which sources one search uses: the built-in learned database and debrid library (always,
 * first, whatever the selection) and every enabled D1 source, narrowed to the addon's
 * FilterProfile.sources when it names any. Secrets are decrypted here, for this search only,
 * and never logged.
 */
import {
  defaultSourceTimeoutMs,
  LEARNED_SOURCE_ID,
  LIBRARY_SOURCE_ID,
  SOURCE_KINDS,
  type Source,
  type SourceKind,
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
import { LIBRARY_ORIGIN } from "./debrid-library.ts";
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
  if (spec.kind === "debrid-library") return LIBRARY_ORIGIN;
  return `${spec.kind}:${spec.name}`;
}

/** display name of the built-in debrid library source */
export const LIBRARY_SOURCE_NAME = "Debrid library";

const LEARNED_SPEC: SourceSpec = {
  id: LEARNED_SOURCE_ID,
  kind: "learned",
  name: LEARNED_SOURCE_NAME,
  config: {},
  secret: null,
};

const LIBRARY_SPEC: SourceSpec = {
  id: LIBRARY_SOURCE_ID,
  kind: "debrid-library",
  name: LIBRARY_SOURCE_NAME,
  config: {},
  secret: null,
};

/** kinds that only run built in; a stored row of one (migration 0010) is never loaded */
const BUILTIN_KINDS: ReadonlySet<SourceKind> = new Set(["learned", "debrid-library"]);
/** kinds this build can run; a record of any other (a removed kind) is skipped */
const KNOWN_KINDS: ReadonlySet<string> = new Set(SOURCE_KINDS);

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
  /** include the debrid library source (the playing addon's account; default false) */
  library?: boolean;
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

  // the built-in sources run whatever the selection names
  if (opts.learned) out.push(registered(LEARNED_SPEC));
  if (opts.library) out.push(registered(LIBRARY_SPEC));

  for (const rec of opts.records ?? []) {
    if (!rec.enabled || !pick(rec.id) || BUILTIN_KINDS.has(rec.kind)) continue;
    if (!KNOWN_KINDS.has(rec.kind)) continue;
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
  const builtin = (spec: SourceSpec, position: number): Source => ({
    id: spec.id,
    kind: spec.kind,
    name: spec.name,
    enabled: true,
    position,
    config: {},
    keyHint: null,
    hasSecret: false,
    origin: "builtin",
    readOnly: true,
    createdAt: null,
    updatedAt: null,
    lastTest: null,
  });
  const implicit: Source[] = [builtin(LEARNED_SPEC, -2), builtin(LIBRARY_SPEC, -1)];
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
