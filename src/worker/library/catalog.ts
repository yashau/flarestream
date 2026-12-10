/**
 * The "Debrid library" catalog: one page of the account's finished torrents as Stremio
 * meta previews. Groups mapped to an IMDb id use it (Cinemeta's meta page, the addon's
 * normal streams); the rest get a FlareStream id (fslib:<group key>) served by
 * library/meta.ts. Newest first; `search` filters by title; `skip` pages.
 */
import type { MediaType, ParsedRelease } from "../core/types.ts";
import type { TitleMatch } from "../meta/tmdb-search.ts";
import type { LibraryItem } from "../sources/debrid-library.ts";
import { FSLIB_PREFIX, groupLibrary, matchesQuery, type LibraryGroup } from "./groups.ts";
import {
  knownMapping,
  mapGroups,
  pruneTable,
  type Mapping,
  type MappingStore,
  type MappingTable,
} from "./mapping.ts";

/** metas per page (Stremio asks for the next page with skip = metas so far) */
export const CATALOG_PAGE_SIZE = 100;
export const LIBRARY_CATALOG_ID = "fslib-library";
export const LIBRARY_CATALOG_NAME = "Debrid library";

export interface MetaPreview {
  id: string;
  type: MediaType;
  name: string;
  poster?: string;
  posterShape: "poster";
  releaseInfo?: string;
  description: string;
}

interface CatalogItem {
  id: string;
  groups: LibraryGroup[];
  mapping: Mapping | null;
}

function itemOf(group: LibraryGroup, table: MappingTable, now: number): CatalogItem {
  const known = knownMapping(group, table, now);
  const mapping = known && known !== "miss" ? known : null;
  return {
    id: mapping?.imdbId ?? `${FSLIB_PREFIX}${group.key}`,
    groups: [group],
    mapping,
  };
}

/** one item per id, at the position of its newest group */
function merge(items: readonly CatalogItem[]): CatalogItem[] {
  const byId = new Map<string, CatalogItem>();
  for (const it of items) {
    const seen = byId.get(it.id);
    if (seen) seen.groups.push(...it.groups);
    else byId.set(it.id, { ...it, groups: [...it.groups] });
  }
  return [...byId.values()];
}

function preview(it: CatalogItem, type: MediaType): MetaPreview {
  const first = it.groups[0] as LibraryGroup;
  const torrents = it.groups.reduce((n, g) => n + g.entries.length, 0);
  const year = it.mapping?.year ?? first.year;
  const out: MetaPreview = {
    id: it.id,
    type,
    name: it.mapping?.name ?? first.title,
    posterShape: "poster",
    description: `In your debrid library (${torrents} ${torrents === 1 ? "torrent" : "torrents"})`,
  };
  if (it.mapping?.poster) out.poster = it.mapping.poster;
  if (year !== null) out.releaseInfo = String(year);
  return out;
}

export interface CatalogDeps {
  parse: (name: string) => ParsedRelease;
  store: MappingStore;
  match: (group: LibraryGroup) => Promise<TitleMatch | null>;
  budget: { used(): number; max: number };
  now: number;
}

export interface CatalogPage {
  metas: MetaPreview[];
  /** lookups run for this page (0 = everything came from the mapping table) */
  lookups: number;
}

export async function catalogPage(
  items: readonly LibraryItem[],
  type: MediaType,
  extra: { search: string | null; skip: number },
  deps: CatalogDeps,
): Promise<CatalogPage> {
  const groups = groupLibrary(items, deps.parse).filter((g) => g.type === type);
  const table = await deps.store.load();
  let list = merge(groups.map((g) => itemOf(g, table, deps.now)));
  const q = extra.search?.trim();
  if (q) {
    list = list.filter(
      (it) =>
        (it.mapping?.name != null && matchesQuery(it.mapping.name, q)) ||
        it.groups.some((g) => matchesQuery(g.title, q)),
    );
  }
  const page = list.slice(extra.skip, extra.skip + CATALOG_PAGE_SIZE);
  const lookups = await mapGroups(
    page.flatMap((it) => it.groups),
    table,
    { match: deps.match, budget: deps.budget, now: deps.now },
  );
  let shown = page;
  if (lookups > 0) {
    await deps.store.save(pruneTable(table, new Set(items.map((i) => i.hash))));
    shown = merge(page.flatMap((it) => it.groups.map((g) => itemOf(g, table, deps.now))));
  }
  return { metas: shown.map((it) => preview(it, type)), lookups };
}

/** Stremio's catalog extra path segment ("search=foo&skip=100") */
export function parseExtra(raw: string | undefined): { search: string | null; skip: number } {
  const params = new URLSearchParams(raw ?? "");
  const skip = Number(params.get("skip") ?? 0);
  const search = params.get("search");
  return {
    search: search?.trim() ? search.trim().slice(0, 100) : null,
    skip: Number.isInteger(skip) && skip > 0 ? Math.min(skip, 100_000) : 0,
  };
}
