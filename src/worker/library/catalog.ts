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
import { foldTitle } from "./names.ts";
import {
  knownMapping,
  lookupDue,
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

/**
 * Groups whose title a mapped group of the same type already carries (its parsed title or
 * its TMDB name) take that mapping, so one title never shows twice ("Neagley" next to
 * tt…). Movies only when the years agree (or one is unknown). Returns how many took one.
 */
export function adoptByTitle(
  groups: readonly LibraryGroup[],
  table: MappingTable,
  now: number,
): number {
  const byTitle = new Map<string, Mapping>();
  for (const g of groups) {
    const m = knownMapping(g, table, now);
    if (!m || m === "miss" || !m.imdbId) continue;
    for (const t of [g.title, m.name]) if (t) byTitle.set(`${g.type}:${foldTitle(t)}`, m);
  }
  let adopted = 0;
  for (const g of groups) {
    const known = knownMapping(g, table, now);
    if (known && known !== "miss" && known.imdbId) continue;
    const m = byTitle.get(`${g.type}:${foldTitle(g.title)}`);
    if (!m) continue;
    if (g.type === "movie" && g.year !== null && m.year !== null && g.year !== m.year) continue;
    for (const e of g.entries) table[e.item.hash] = m;
    adopted++;
  }
  return adopted;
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

function preview(it: CatalogItem, type: MediaType, placeholder?: string): MetaPreview {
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
  const poster = it.mapping?.poster ?? placeholder;
  if (poster) out.poster = poster;
  if (year !== null) out.releaseInfo = String(year);
  return out;
}

export interface CatalogDeps {
  parse: (name: string) => ParsedRelease;
  store: MappingStore;
  match: (group: LibraryGroup) => Promise<TitleMatch | null>;
  budget: { used(): number; max: number };
  now: number;
  /** poster for items with none from TMDB/Kitsu (absolute URL); absent = no poster */
  placeholderPoster?: string;
}

export interface CatalogPage {
  metas: MetaPreview[];
  /** lookups run for this page (0 = everything came from the mapping table) */
  lookups: number;
  /** groups on this page still waiting for a lookup (the budget ran out, or it failed) */
  pending: number;
}

export async function catalogPage(
  items: readonly LibraryItem[],
  type: MediaType,
  extra: { search: string | null; skip: number },
  deps: CatalogDeps,
): Promise<CatalogPage> {
  const groups = groupLibrary(items, deps.parse).filter((g) => g.type === type);
  const table = await deps.store.load();
  let adopted = adoptByTitle(groups, table, deps.now);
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
  if (lookups > 0) adopted += adoptByTitle(groups, table, deps.now);
  if (lookups > 0 || adopted > 0) {
    await deps.store.save(pruneTable(table, new Set(items.map((i) => i.hash))));
    shown = merge(page.flatMap((it) => it.groups.map((g) => itemOf(g, table, deps.now))));
  }
  const pending = page
    .flatMap((it) => it.groups)
    .filter((g) => lookupDue(g, table, deps.now)).length;
  return { metas: shown.map((it) => preview(it, type, deps.placeholderPoster)), lookups, pending };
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
