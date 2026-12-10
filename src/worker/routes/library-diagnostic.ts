/**
 * Admin diagnostics for the library catalog's title mapping:
 *   GET /api/addons/:id/library-mapping?type=movie|series&q=…&skip=0&limit=…
 * Per library item: how its name was read (title / year / type), what the mapping table
 * holds, and, for up to LOOKUP_LIMIT items not mapped to an IMDb id, a fresh lookup with
 * every TMDB search sent (query, year, language), its result count and top hits, and the
 * decision. Nothing is saved: the catalog keeps its own table. No key is in the answer.
 */
import { createAnimeIdResolver } from "../anime/ids.ts";
import type { MediaType } from "../core/types.ts";
import { accountKeyHash } from "../debrid/common.ts";
import { errorMessage, redact, tmdbKey } from "../lib/env.ts";
import { groupLibrary, matchesQuery } from "../library/groups.ts";
import {
  budgetFetch,
  knownMapping,
  MAP_SUBREQUESTS_PER_PAGE,
  mappingStore,
  matchGroup,
  MAX_FETCHES_PER_LOOKUP,
} from "../library/mapping.ts";
import { createTmdbSearch, type TmdbSearchTrace } from "../meta/tmdb-search.ts";
import { apiError, type C, type ServerCtx } from "./context.ts";
import { memoParse, openLibrary } from "./library.ts";

/** items listed per request */
export const DIAGNOSTIC_MAX_ITEMS = 100;
/** fresh lookups per request (one catalog page's subrequest budget) */
export const LOOKUP_LIMIT = Math.floor(MAP_SUBREQUESTS_PER_PAGE / MAX_FETCHES_PER_LOOKUP);

const int = (v: string | undefined, dflt: number, max: number) => {
  const n = Number(v ?? dflt);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, max) : dflt;
};

export async function libraryMappingResponse(c: C, sc: ServerCtx): Promise<Response> {
  const repo = sc.repo(c.env);
  const addon = await repo.getAddon(c.req.param("id") ?? "");
  if (!addon) return apiError(c, 404, "addon not found");
  const type: MediaType = c.req.query("type") === "series" ? "series" : "movie";
  const q = c.req.query("q")?.trim().slice(0, 100) ?? "";
  const skip = int(c.req.query("skip"), 0, 100_000);
  const limit = int(c.req.query("limit"), 20, DIAGNOSTIC_MAX_ITEMS);
  const lib = await openLibrary(c, sc, repo, addon);
  if (!lib)
    return apiError(c, 502, "the debrid library could not be read (see the addon's events)");

  const parse = memoParse(sc.deps.engine);
  const all = groupLibrary(lib.items, parse).filter((g) => g.type === type);
  const groups = (q ? all.filter((g) => matchesQuery(g.title, q)) : all).slice(skip, skip + limit);
  const now = sc.now();
  const accountHash = await accountKeyHash(lib.account.provider, lib.account.apiKey);
  const table = await mappingStore(lib.cache, accountHash, type).load();
  const budget = budgetFetch((input, init) => fetch(input, init), MAP_SUBREQUESTS_PER_PAGE);
  const key = tmdbKey(c.env);
  let searches: TmdbSearchTrace[] = [];
  const tmdb = key
    ? createTmdbSearch(key, { fetch: budget.fetch, onSearch: (s) => searches.push(s) })
    : null;
  const ids = createAnimeIdResolver({ store: lib.cache, fetch: budget.fetch, now: () => now });

  const items = [];
  let lookups = 0;
  for (const g of groups) {
    const known = knownMapping(g, table, now);
    const stored = g.entries.map((e) => table[e.item.hash] ?? null);
    const row = {
      key: g.key,
      title: g.title,
      year: g.year,
      type: g.type,
      torrents: g.entries.length,
      names: g.entries.slice(0, 3).map((e) => e.item.name),
      known: known === "miss" ? "miss" : known,
      stored,
      lookup: null as unknown,
    };
    const mapped = known !== null && known !== "miss" && known.imdbId !== null;
    if (!mapped && lookups < LOOKUP_LIMIT) {
      lookups++;
      searches = [];
      try {
        const found = await matchGroup(g, { tmdb, ids, fetch: budget.fetch });
        row.lookup = { searches, decision: found ? "match" : "no match", found };
      } catch (err) {
        const message = redact(errorMessage(err), c.env, [lib.account.apiKey, key ?? ""]);
        row.lookup = { searches, decision: "failed", error: message };
      }
    }
    items.push(row);
  }
  return c.json({
    type,
    total: all.length,
    skip,
    tmdb: key ? "configured" : "missing",
    lookups,
    lookupLimit: LOOKUP_LIMIT,
    items,
  });
}
