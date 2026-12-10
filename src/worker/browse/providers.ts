/**
 * Collects the provider folders' modules into lookup tables for the dispatcher. One import
 * line per folder, fixed here, so each provider PR only edits files inside its own folder.
 */
import { CATALOGS, type CatalogProviderName } from "@shared/browse.ts";
import { animeModule } from "./anime/index.ts";
import { artModule } from "./art/index.ts";
import { listsModule } from "./lists/index.ts";
import { miscModule } from "./misc/index.ts";
import { ratingsModule } from "./ratings/index.ts";
import { tmdbModule } from "./tmdb/index.ts";
import type { BrowseModule, CatalogProvider, Enricher, MetaBuilder } from "./types.ts";

/** Module per folder; the key is the registry `provider` its catalogs must carry (if any). */
export type ModuleTable = Record<CatalogProviderName | "art" | "ratings", BrowseModule | undefined>;

export const MODULES: ModuleTable = {
  library: undefined, // routes/library.ts, dispatched by id before these tables
  lists: listsModule,
  tmdb: tmdbModule,
  anime: animeModule,
  misc: miscModule,
  art: artModule,
  ratings: ratingsModule,
};

export interface ProviderTables {
  catalogs: Map<string, CatalogProvider>;
  /** in folder order; the first whose prefix matches the id builds it */
  meta: MetaBuilder[];
  /** in folder order (art before ratings) */
  enrichers: Enricher[];
}

/**
 * Lookup tables. Throws when a module claims a catalog id the registry does not have, that
 * belongs to another folder, or that another provider already claims.
 */
export function buildTables(modules: ModuleTable): ProviderTables {
  const catalogs = new Map<string, CatalogProvider>();
  const meta: MetaBuilder[] = [];
  const enrichers: Enricher[] = [];
  for (const [folder, mod] of Object.entries(modules)) {
    if (!mod) continue;
    for (const p of mod.catalogs) {
      for (const id of p.ids) {
        const defs = CATALOGS.filter((d) => d.id === id);
        if (defs.length === 0) throw new Error(`browse: ${folder} claims unknown catalog ${id}`);
        if (defs.some((d) => d.provider !== folder)) {
          throw new Error(`browse: ${folder} claims ${id}, which belongs to another folder`);
        }
        if (catalogs.has(id)) throw new Error(`browse: catalog ${id} claimed twice`);
        catalogs.set(id, p);
      }
    }
    meta.push(...mod.meta);
    enrichers.push(...mod.enrichers);
  }
  return { catalogs, meta, enrichers };
}

let tables: ProviderTables | null = null;

/** The tables built from MODULES (once per isolate). */
export function providerTables(): ProviderTables {
  tables ??= buildTables(MODULES);
  return tables;
}

/** The builder for an id: the first whose prefix the id starts with. */
export function metaBuilderFor(builders: readonly MetaBuilder[], id: string) {
  return builders.find((b) => b.prefixes.some((p) => id.startsWith(p)));
}
