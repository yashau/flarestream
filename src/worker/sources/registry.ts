/**
 * Source registry: kind → factory. Every configured source (D1 `sources` rows, the Prowlarr
 * from Worker secrets, the built-in learned database) becomes a SourceProvider here.
 *
 * Adding a kind: extend SOURCE_KINDS / SOURCE_CONFIG_SCHEMAS / SOURCE_KIND_INFO in
 * src/shared/sources.ts, write `createXxxSource(config, secret, ctx, spec)` in its own module
 * and add it to SOURCE_FACTORIES below (TypeScript requires an entry for every kind).
 *
 * Rules for a factory's provider:
 * - use ctx.fetch for every request (it is the search's shared connection pool) and
 *   ctx.cache for caching; honour the AbortSignal passed to search();
 * - throw on failure (the pipeline records it per source; other sources still count);
 * - error messages must not contain the secret or full URLs (lib/http.ts helpers are safe);
 * - return SourceResult[] with `origin` set to something short (tracker / indexer name).
 */
import { SOURCE_CONFIG_SCHEMAS, type SourceConfigOf, type SourceKind } from "@shared/sources.ts";
import type { SourceContext, SourceProvider, SourceSpec } from "../core/types.ts";
import { createDmmSource } from "./dmm/source.ts";
import { createTorboxSearchSource } from "./torbox-search.ts";
import { createZileanSource } from "./zilean.ts";

export type SourceFactory<K extends SourceKind> = (
  config: SourceConfigOf<K>,
  secret: string | null,
  ctx: SourceContext,
  spec: SourceSpec,
) => SourceProvider;

type AnyFactory = (spec: SourceSpec, ctx: SourceContext) => SourceProvider;

/** Wraps a typed factory: validates the stored config against the kind's schema first. */
export function defineSource<K extends SourceKind>(kind: K, factory: SourceFactory<K>): AnyFactory {
  return (spec, ctx) => {
    const parsed = SOURCE_CONFIG_SCHEMAS[kind].safeParse(spec.config);
    if (!parsed.success) throw new Error(`${spec.name}: invalid ${kind} settings`);
    return factory(parsed.data as SourceConfigOf<K>, spec.secret, ctx, spec);
  };
}

const notYet =
  (kind: SourceKind): AnyFactory =>
  () => {
    throw new Error(`${kind} sources are not available yet`);
  };

export const SOURCE_FACTORIES: Record<SourceKind, AnyFactory> = {
  prowlarr: notYet("prowlarr"),
  torznab: notYet("torznab"),
  "stremio-addon": notYet("stremio-addon"),
  "debrid-library": notYet("debrid-library"),
  dmm: defineSource("dmm", createDmmSource),
  learned: notYet("learned"),
  "torbox-search": defineSource("torbox-search", createTorboxSearchSource),
  zilean: defineSource("zilean", createZileanSource),
};

export function createSource(spec: SourceSpec, ctx: SourceContext): SourceProvider {
  return SOURCE_FACTORIES[spec.kind](spec, ctx);
}
