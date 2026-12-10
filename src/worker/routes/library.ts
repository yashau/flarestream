/**
 * Library catalog routes under /u/:token (src/worker/library):
 *   GET catalog/:type/fslib-library[/search=…&skip=…].json  the account's finished torrents
 *   GET meta/:type/fslib:<key>.json                          an item without an IMDb id
 *   stream/:type/fslib:… (called from routes/stremio.ts)     its files, via /play
 * The catalog is always in the manifest; the addon's "libraryCatalog" filter switch only
 * empties it.
 */
import { createAnimeIdResolver } from "../anime/ids.ts";
import { withAttribution } from "../browse/attribution.ts";
import { rawCatalogExtra } from "../browse/extra.ts";
import type { DebridFile, EngineApi, MediaType, ParsedRelease } from "../core/types.ts";
import { accountKeyHash } from "../debrid/common.ts";
import { debridModule } from "../debrid/registry.ts";
import type { AddonRecord, Repo } from "../db/repo.ts";
import { createKvCache } from "../lib/kv-cache.ts";
import { errorMessage, redact, tmdbKey } from "../lib/env.ts";
import { catalogPage, LIBRARY_CATALOG_ID, parseExtra } from "../library/catalog.ts";
import { groupLibrary } from "../library/groups.ts";
import {
  budgetFetch,
  knownMapping,
  MAP_SUBREQUESTS_PER_PAGE,
  mappingStore,
  matchGroup,
} from "../library/mapping.ts";
import {
  findGroup,
  groupVideos,
  libraryMeta,
  libraryStream,
  MAX_GROUP_TORRENTS,
  parseFslibId,
  selectVideos,
  type FslibId,
} from "../library/meta.ts";
import { createTmdbSearch } from "../meta/tmdb-search.ts";
import {
  LIBRARY_CACHE_S,
  LIBRARY_DEFAULT_TIMEOUT_MS,
  loadLibrary,
} from "../sources/debrid-library.ts";
import { MAX_OUTBOUND_CONNECTIONS } from "../lib/http.ts";
import { createConnectionPool, pooledCache, SOURCE_CACHE_PREFIX } from "../sources/pool.ts";
import { originOf, type C, type ServerCtx } from "./context.ts";
import { openAddonAccount, type OpenAccount } from "./debrid-account.ts";
import { recordEvent } from "./events.ts";

/** neutral poster for library items without one (public/library-poster.png) */
export const PLACEHOLDER_POSTER_PATH = "/library-poster.png";
const placeholderPoster = (c: C) => `${originOf(c)}${PLACEHOLDER_POSTER_PATH}`;

/** short client cache for a failed or empty answer */
const RETRY_CACHE_S = 60;
/** client cache while titles on the page still wait for a lookup: the next view maps more */
export const PENDING_CACHE_S = 10;
/** parsed library names kept per isolate (parsing ~300 names is most of a page's CPU) */
export const PARSE_MEMO_MAX = 5000;
const parseMemos = new WeakMap<EngineApi, Map<string, ParsedRelease>>();

/** the engine's parser, memoised per isolate for library names */
export function memoParse(engine: EngineApi): (name: string) => ParsedRelease {
  let memo = parseMemos.get(engine);
  if (!memo) {
    memo = new Map();
    parseMemos.set(engine, memo);
  }
  const m = memo;
  return (name) => {
    let p = m.get(name);
    if (!p) {
      if (m.size >= PARSE_MEMO_MAX) m.clear();
      p = engine.parseRelease(name);
      m.set(name, p);
    }
    return p;
  };
}

export function mediaType(type: string | undefined): MediaType | null {
  return type === "movie" || type === "series" ? type : null;
}

/** /:id or /:id/:extra with the ".json" suffix removed */
export const stripJson = (s: string | undefined) => (s ?? "").replace(/\.json$/, "");

/** whether the addon shows its library catalog (absent = on) */
export const catalogEnabled = (addon: AddonRecord) => addon.filters.libraryCatalog !== false;

export interface Opened {
  account: OpenAccount;
  items: Awaited<ReturnType<typeof loadLibrary>>;
  cache: ReturnType<typeof createKvCache>;
}

export async function openLibrary(
  c: C,
  sc: ServerCtx,
  repo: Repo,
  addon: AddonRecord,
): Promise<Opened | null> {
  const opened = await openAddonAccount(c.env, repo, addon);
  if (!opened.ok) {
    recordEvent(c, sc, repo, addon, { kind: "error", detail: opened.message });
    return null;
  }
  const { account } = opened;
  const cache = createKvCache(c.env.CACHE, SOURCE_CACHE_PREFIX);
  try {
    // the listing entry is shared with the stream source, which stores it time-stamped
    const listing = pooledCache(c.env.CACHE, createConnectionPool(MAX_OUTBOUND_CONNECTIONS));
    const items = await loadLibrary(account, listing, {
      signal: c.req.raw.signal,
      timeoutMs: LIBRARY_DEFAULT_TIMEOUT_MS,
    });
    return { account, items, cache };
  } catch (err) {
    const detail = redact(`library: ${errorMessage(err)}`, c.env, [account.apiKey]);
    recordEvent(c, sc, repo, addon, { kind: "error", detail });
    return null;
  }
}

export async function catalogResponse(
  c: C,
  sc: ServerCtx,
  found: { addon: AddonRecord; repo: Repo },
): Promise<Response> {
  const { addon, repo } = found;
  const type = mediaType(c.req.param("type"));
  const empty = () => {
    c.header("Cache-Control", `private, max-age=${RETRY_CACHE_S}`);
    return c.json({ metas: [], cacheMaxAge: RETRY_CACHE_S });
  };
  if (!type || stripJson(c.req.param("id")) !== LIBRARY_CATALOG_ID || !catalogEnabled(addon)) {
    return empty();
  }
  const lib = await openLibrary(c, sc, repo, addon);
  if (!lib) return empty();
  const budget = budgetFetch((input, init) => fetch(input, init), MAP_SUBREQUESTS_PER_PAGE);
  const key = tmdbKey(c.env);
  const tmdb = key ? createTmdbSearch(key, { fetch: budget.fetch }) : null;
  const ids = createAnimeIdResolver({ store: lib.cache, fetch: budget.fetch, now: () => sc.now() });
  const store = mappingStore(
    lib.cache,
    await accountKeyHash(lib.account.provider, lib.account.apiKey),
    type,
  );
  const page = await catalogPage(lib.items, type, parseExtra(rawCatalogExtra(c.req.url)), {
    parse: memoParse(sc.deps.engine),
    store,
    match: (g) => matchGroup(g, { tmdb, ids, fetch: budget.fetch }),
    budget,
    now: sc.now(),
    placeholderPoster: placeholderPoster(c),
  });
  const maxAge = page.pending > 0 ? PENDING_CACHE_S : LIBRARY_CACHE_S;
  c.header("Cache-Control", `private, max-age=${maxAge}`);
  return c.json({ metas: page.metas, cacheMaxAge: maxAge });
}

/** the fslib group, its mapping and its videos (files listed by the debrid service) */
async function loadItem(
  c: C,
  sc: ServerCtx,
  found: { addon: AddonRecord; repo: Repo },
  type: MediaType,
  id: FslibId,
  withFiles: boolean,
) {
  const lib = await openLibrary(c, sc, found.repo, found.addon);
  if (!lib) return null;
  const parse = memoParse(sc.deps.engine);
  const group = findGroup(groupLibrary(lib.items, parse), type, id.key);
  if (!group) return null;
  const accountHash = await accountKeyHash(lib.account.provider, lib.account.apiKey);
  let files = new Map<string, DebridFile[] | undefined>();
  const libraryFiles = debridModule(lib.account.provider).libraryFiles;
  if (withFiles && libraryFiles) {
    // the service's availability check lists no files: read the torrents' own file lists
    files = await libraryFiles(group.entries.slice(0, MAX_GROUP_TORRENTS), {
      apiKey: lib.account.apiKey,
      accountHash,
      cache: lib.cache,
      signal: c.req.raw.signal,
    });
  } else if (withFiles) {
    const debrid = sc.deps.integrations.createDebridProvider(
      lib.account.provider,
      lib.account.apiKey,
      { selectFile: (f, t) => sc.deps.engine.selectFile(f, t), cache: c.env.CACHE },
    );
    const hashes = group.entries.slice(0, MAX_GROUP_TORRENTS).map((e) => e.item.hash);
    try {
      const avail = await debrid.checkAvailability(hashes);
      files = new Map(hashes.map((h) => [h, avail.get(h)?.files]));
    } catch {
      // no file lists: each torrent becomes one video, its main file picked on play
    }
  }
  const store = mappingStore(lib.cache, accountHash, type);
  const known = knownMapping(group, await store.load(), sc.now());
  return {
    group,
    mapping: known && known !== "miss" ? known : null,
    videos: groupVideos(group, files, parse),
    provider: lib.account.provider,
  };
}

export async function metaResponse(
  c: C,
  sc: ServerCtx,
  found: { addon: AddonRecord; repo: Repo },
): Promise<Response | null> {
  const type = mediaType(c.req.param("type"));
  const id = parseFslibId(stripJson(c.req.param("id")));
  if (!type || !id || id.video) return null;
  const item = await loadItem(c, sc, found, type, id, type === "series");
  if (!item) return null;
  c.header("Cache-Control", `private, max-age=${LIBRARY_CACHE_S}`);
  return c.json({
    meta: withAttribution(libraryMeta(item.group, item.mapping, item.videos, placeholderPoster(c))),
    cacheMaxAge: LIBRARY_CACHE_S,
  });
}

/** streams for an fslib id (null: not an fslib id) */
export async function fslibStreams(
  c: C,
  sc: ServerCtx,
  found: { addon: AddonRecord; repo: Repo },
  type: string | undefined,
  rawId: string,
): Promise<Response | null> {
  const id = parseFslibId(rawId);
  if (!id) return null;
  const t = mediaType(type);
  const item = t ? await loadItem(c, sc, found, t, id, true) : null;
  const videos = item ? selectVideos(id.key, item.videos, id) : [];
  const parse = memoParse(sc.deps.engine);
  const streams = videos
    .sort((a, b) => (b.size ?? 0) - (a.size ?? 0))
    .map((v) =>
      libraryStream(v, {
        origin: originOf(c),
        token: found.addon.token,
        addonName: found.addon.name,
        parse,
        debrid: item?.provider,
      }),
    );
  const maxAge = streams.length > 0 ? LIBRARY_CACHE_S : RETRY_CACHE_S;
  c.header("Cache-Control", `private, max-age=${maxAge}`);
  return c.json({ streams, cacheMaxAge: maxAge });
}
