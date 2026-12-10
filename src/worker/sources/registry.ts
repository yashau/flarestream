/**
 * Source registry: kind → factory. Every configured source (D1 `sources` rows and the built-in
 * learned database) becomes a SourceProvider here.
 *
 * Adding a kind: extend SOURCE_KINDS / SOURCE_CONFIG_SCHEMAS / SOURCE_KIND_INFO in
 * src/shared/sources.ts, export `const createXxxSource: SourceFactory<"xxx"> = (config, secret,
 * ctx, spec) => …` from its own module (import SourceFactory type-only: this file imports the
 * modules, so a value import back would be a cycle) and add one sorted line to
 * SOURCE_FACTORIES below (TypeScript requires an entry for every kind).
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
import { createAnimeToshoSource } from "./animetosho.ts";
import { createComandoSource } from "./comando.ts";
import { createDebridLibrarySource } from "./debrid-library.ts";
import { createDmmSource } from "./dmm/source.ts";
import { createEztvSource } from "./eztv.ts";
import { createKnabenSource } from "./knaben.ts";
import { createLearnedSource } from "./learned.ts";
import { createNekoBtSource } from "./nekobt.ts";
import { createRutorSource } from "./rutor.ts";
import { createSeadexSource } from "./seadex.ts";
import { createStremioAddonSource } from "./stremio-addon.ts";
import { createTokyoToshoSource } from "./tokyotosho.ts";
import { createTorboxSearchSource } from "./torbox-search.ts";
import { createTorrentDbSource } from "./torrent-db.ts";
import { createTorrentsCsvSource } from "./torrents-csv.ts";
import { createTorznabSource } from "./torznab.ts";
import { createYtsSource } from "./yts.ts";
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

// one entry per kind, one line each, sorted by kind
export const SOURCE_FACTORIES: Record<SourceKind, AnyFactory> = {
  animetosho: defineSource("animetosho", createAnimeToshoSource),
  comando: defineSource("comando", createComandoSource),
  "debrid-library": defineSource("debrid-library", createDebridLibrarySource),
  dmm: defineSource("dmm", createDmmSource),
  eztv: defineSource("eztv", createEztvSource),
  knaben: defineSource("knaben", createKnabenSource),
  learned: defineSource("learned", createLearnedSource),
  nekobt: defineSource("nekobt", createNekoBtSource),
  rutor: defineSource("rutor", createRutorSource),
  seadex: defineSource("seadex", createSeadexSource),
  "stremio-addon": defineSource("stremio-addon", createStremioAddonSource),
  tokyotosho: defineSource("tokyotosho", createTokyoToshoSource),
  "torbox-search": defineSource("torbox-search", createTorboxSearchSource),
  "torrent-db": defineSource("torrent-db", createTorrentDbSource),
  "torrents-csv": defineSource("torrents-csv", createTorrentsCsvSource),
  torznab: defineSource("torznab", createTorznabSource),
  yts: defineSource("yts", createYtsSource),
  zilean: defineSource("zilean", createZileanSource),
};

export function createSource(spec: SourceSpec, ctx: SourceContext): SourceProvider {
  return SOURCE_FACTORIES[spec.kind](spec, ctx);
}
