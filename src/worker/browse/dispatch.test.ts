import { beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { CATALOGS, catalogGenres, type BrowseSettings } from "@shared/browse.ts";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { harness, seedAddon, T0, TEST_ORIGIN } from "../routes/test-fakes.ts";
import { ATTRIBUTION_LINKS } from "./attribution.ts";
import { deployKvKey } from "../lib/deploy-cache.ts";
import { META_KV_PREFIX } from "./cache.ts";
import { providerTables, type ProviderTables } from "./providers.ts";
import type { CatalogQuery, Enricher, MetaBuilder, MetaPreview } from "./types.ts";

const fake = vi.hoisted(() => ({ tables: null as ProviderTables | null }));

vi.mock("./providers.ts", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./providers.ts")>();
  return { ...mod, providerTables: () => fake.tables ?? mod.providerTables() };
});

const O = TEST_ORIGIN;
const ITEM: MetaPreview = { id: "tmdb:603", type: "movie", name: "The Matrix" };

function tables(over: Partial<ProviderTables> = {}): ProviderTables {
  return { catalogs: new Map(), meta: [], enrichers: [], ...over };
}

function listing(metas: MetaPreview[] | Error) {
  return vi.fn(async (_q: CatalogQuery) => {
    if (metas instanceof Error) throw metas;
    return { metas };
  });
}

async function setup(browse?: BrowseSettings, env: Record<string, string> = {}) {
  const h = harness({ env });
  const addon = await seedAddon(h.repo, { filters: { ...DEFAULT_FILTERS, browse } });
  const base = `/u/${addon.token}`;
  const get = async (path: string) => {
    const res = await h.call(`${base}${path}`, {}, O);
    return { res, body: (await res.json()) as Record<string, unknown> };
  };
  return { h, get };
}

beforeEach(() => {
  fake.tables = null;
});

describe("catalog dispatch", () => {
  it("answers every catalog with an empty list, never an error, when remote services have nothing", async () => {
    // registered providers answer from these (tests never reach the network)
    const offline = vi.fn<typeof fetch>(async () => new Response("{}", { status: 404 }));
    vi.stubGlobal("fetch", offline);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const { get } = await setup();
    for (const def of CATALOGS) {
      if (def.provider === "library" || providerTables().catalogs.has(def.id)) continue;
      const extra =
        def.placement === "search"
          ? "/search=matrix"
          : def.placement === "discover"
            ? `/genre=${encodeURIComponent(catalogGenres(def, T0)[0] ?? "")}`
            : "";
      const { res, body } = await get(`/catalog/${def.type}/${def.id}${extra}.json`);
      expect(res.status, `${def.type}/${def.id}`).toBe(200);
      expect(body.metas).toEqual([]);
    }
  });

  it("serves an enabled provider's page with long cache headers, from the edge cache after", async () => {
    const list = listing([ITEM]);
    fake.tables = tables({ catalogs: new Map([["fs.tmdb.trending", { ids: [], list }]]) });
    const { get } = await setup();
    const first = await get("/catalog/movie/fs.tmdb.trending/genre=Action&skip=20.json");
    expect(first.body).toEqual({ metas: [ITEM], cacheMaxAge: 3600 });
    expect(first.res.headers.get("Cache-Control")).toBe(
      "private, max-age=3600, stale-while-revalidate=21600",
    );
    expect(list.mock.calls[0]?.[0].extra).toEqual({ genre: "Action", search: null, skip: 20 });
    const again = await get("/catalog/movie/fs.tmdb.trending/genre=Action&skip=20.json");
    expect(again.body.metas).toEqual([ITEM]);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("starts fresh pages on every deploy (a new version never serves older code's pages)", async () => {
    const NEW: MetaPreview = { ...ITEM, name: "The Matrix (fixed)" };
    const list = vi
      .fn(async (_q: CatalogQuery) => ({ metas: [NEW] }))
      .mockResolvedValueOnce({ metas: [ITEM] });
    fake.tables = tables({ catalogs: new Map([["fs.tmdb.top_rated", { ids: [], list }]]) });
    const { h, get } = await setup();
    h.env.CF_VERSION_METADATA = { id: "version-1" };
    expect((await get("/catalog/movie/fs.tmdb.top_rated.json")).body.metas).toEqual([ITEM]);
    expect((await get("/catalog/movie/fs.tmdb.top_rated.json")).body.metas).toEqual([ITEM]);
    h.env.CF_VERSION_METADATA = { id: "version-2" };
    expect((await get("/catalog/movie/fs.tmdb.top_rated.json")).body.metas).toEqual([NEW]);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("runs the enrichers' preview hooks after the page cache, on every request", async () => {
    const list = listing([ITEM]);
    let rating = "7.0";
    const enricher: Enricher = {
      name: "test",
      enrich: async (m) => m,
      enrichPreviews: (metas) => metas.map((m) => ({ ...m, imdbRating: rating })),
    };
    fake.tables = tables({
      catalogs: new Map([["fs.tmdb.trending", { ids: [], list }]]),
      enrichers: [enricher],
    });
    const { get } = await setup();
    const first = await get("/catalog/movie/fs.tmdb.trending.json");
    expect(first.body.metas).toEqual([{ ...ITEM, imdbRating: "7.0" }]);
    rating = "8.0";
    const again = await get("/catalog/movie/fs.tmdb.trending.json");
    expect(again.body.metas).toEqual([{ ...ITEM, imdbRating: "8.0" }]);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("answers a switched-off catalog from settings alone", async () => {
    const list = listing([ITEM]);
    fake.tables = tables({ catalogs: new Map([["fs.tmdb.trending", { ids: [], list }]]) });
    const { get } = await setup({ catalogs: { "movie/fs.tmdb.trending": false } });
    const off = await get("/catalog/movie/fs.tmdb.trending.json");
    expect(off.body.metas).toEqual([]);
    expect(off.res.headers.get("Cache-Control")).toBe("private, max-age=300");
    const on = await get("/catalog/series/fs.tmdb.trending.json");
    expect(on.body.metas).toEqual([ITEM]);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("is empty without the catalog's key", async () => {
    const list = listing([ITEM]);
    fake.tables = tables({ catalogs: new Map([["fs.tmdb.popular", { ids: [], list }]]) });
    const { get } = await setup(undefined, { TMDB_API_KEY: " " });
    expect((await get("/catalog/movie/fs.tmdb.popular.json")).body.metas).toEqual([]);
    expect(list).not.toHaveBeenCalled();
  });

  it("answers Nuvio TV's extra-less home request to a Discover-only row with an empty list", async () => {
    const list = listing([ITEM]);
    fake.tables = tables({ catalogs: new Map([["fs.tmdb.genre", { ids: [], list }]]) });
    const { get } = await setup();
    const bare = await get("/catalog/series/fs.tmdb.genre.json");
    expect(bare.res.status).toBe(200);
    expect(bare.body.metas).toEqual([]);
    expect((await get("/catalog/series/fs.tmdb.genre/genre=Nope.json")).body.metas).toEqual([]);
    expect(list).not.toHaveBeenCalled();
    const ok = await get("/catalog/series/fs.tmdb.genre/genre=Sci-Fi%20%26%20Fantasy.json");
    expect(ok.body.metas).toEqual([ITEM]);
    expect(list.mock.calls[0]?.[0].extra.genre).toBe("Sci-Fi & Fantasy");
  });

  it("requires search on search catalogs", async () => {
    const list = listing([ITEM]);
    fake.tables = tables({ catalogs: new Map([["fs.search", { ids: [], list }]]) });
    const { get } = await setup();
    expect((await get("/catalog/movie/fs.search.json")).body.metas).toEqual([]);
    expect(list).not.toHaveBeenCalled();
    expect((await get("/catalog/movie/fs.search/search=matrix.json")).body.metas).toEqual([ITEM]);
  });

  it("turns a provider failure into an empty list and caches nothing", async () => {
    const list = listing(new Error("TMDB 500"));
    fake.tables = tables({ catalogs: new Map([["fs.tmdb.top_rated", { ids: [], list }]]) });
    const { get } = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await get("/catalog/movie/fs.tmdb.top_rated.json");
    warn.mockRestore();
    expect(res.res.status).toBe(200);
    expect(res.body).toEqual({ metas: [], cacheMaxAge: 60 });
    await get("/catalog/movie/fs.tmdb.top_rated.json");
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("does not cache an empty page (a rate-limited remote service is asked again)", async () => {
    const list = vi
      .fn(async (_q: CatalogQuery) => ({ metas: [ITEM] }))
      .mockResolvedValueOnce({ metas: [] });
    fake.tables = tables({ catalogs: new Map([["fs.tmdb.popular", { ids: [], list }]]) });
    const { get } = await setup();
    const first = await get("/catalog/series/fs.tmdb.popular.json");
    expect(first.body).toEqual({ metas: [], cacheMaxAge: 60 });
    expect((await get("/catalog/series/fs.tmdb.popular.json")).body.metas).toEqual([ITEM]);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("keeps list slots empty until bound, and passes the binding", async () => {
    const list = listing([ITEM]);
    fake.tables = tables({ catalogs: new Map([["fs.list.1", { ids: [], list }]]) });
    const unbound = await setup();
    expect((await unbound.get("/catalog/movie/fs.list.1.json")).body.metas).toEqual([]);
    expect(list).not.toHaveBeenCalled();
    const slot = { slot: 1, type: "movie" as const, source: "tmdb-list" as const, ref: "8136" };
    const bound = await setup({ slots: [slot] });
    expect((await bound.get("/catalog/movie/fs.list.1.json")).body.metas).toEqual([ITEM]);
    expect(list.mock.calls[0]?.[0].slot).toEqual(slot);
  });

  it("answers unknown catalogs and types with an empty list", async () => {
    const { get } = await setup();
    expect((await get("/catalog/movie/fs.nope.json")).body.metas).toEqual([]);
    expect((await get("/catalog/anime/fs.tmdb.trending.json")).body.metas).toEqual([]);
  });
});

describe("meta dispatch", () => {
  const builder = (fn?: () => never): MetaBuilder & { build: ReturnType<typeof vi.fn> } => ({
    prefixes: ["tt", "tmdb:"],
    build: vi.fn(async (q) => {
      if (fn) fn();
      return { meta: { id: q.id, type: q.type, name: "Breaking Bad" }, ttlSeconds: 7200 };
    }),
  });

  it("404s non-library ids while no builder claims them (clients fall back to Cinemeta)", async () => {
    const { get } = await setup();
    expect((await get("/meta/series/tt0903747.json")).res.status).toBe(404);
  });

  it("builds, caches in KV and enriches per request", async () => {
    const b = builder();
    const enricher: Enricher = {
      name: "logo",
      enrich: async (meta) => ({ ...meta, logo: "https://img.example.com/logo.png" }),
    };
    fake.tables = tables({ meta: [b], enrichers: [enricher] });
    const { h, get } = await setup({ language: "de-DE" });
    const first = await get("/meta/series/tt0903747.json");
    expect(first.res.status).toBe(200);
    expect(first.body).toEqual({
      meta: {
        id: "tt0903747",
        type: "series",
        name: "Breaking Bad",
        logo: "https://img.example.com/logo.png",
        // TheTVDB and TMDB attribution, required on every title page
        links: ATTRIBUTION_LINKS,
      },
      cacheMaxAge: 7200,
    });
    expect([...h.env.kv.store.keys()]).toContain(
      deployKvKey("dev", `${META_KV_PREFIX}dev:de-DE:series:tt0903747`),
    );
    // the cached meta is stored before enrichment and attribution (its shape is unchanged)
    const stored =
      h.env.kv.store.get(deployKvKey("dev", `${META_KV_PREFIX}dev:de-DE:series:tt0903747`))
        ?.value ?? "";
    expect(stored).not.toContain("logo");
    expect(stored).not.toContain("thetvdb.com");
    await get("/meta/series/tt0903747.json");
    expect(b.build).toHaveBeenCalledTimes(1);
  });

  it("rebuilds metas after a deploy (older code's metas stay behind in KV)", async () => {
    const b = builder();
    fake.tables = tables({ meta: [b] });
    const { h, get } = await setup();
    h.env.CF_VERSION_METADATA = { id: "version-1" };
    await get("/meta/series/tt0903747.json");
    await get("/meta/series/tt0903747.json");
    expect(b.build).toHaveBeenCalledTimes(1);
    h.env.CF_VERSION_METADATA = { id: "version-2" };
    await get("/meta/series/tt0903747.json");
    expect(b.build).toHaveBeenCalledTimes(2);
    expect([...h.env.kv.store.keys()]).toEqual(
      expect.arrayContaining([
        deployKvKey("version-1", `${META_KV_PREFIX}version-1:en-US:series:tt0903747`),
        deployKvKey("version-2", `${META_KV_PREFIX}version-2:en-US:series:tt0903747`),
      ]),
    );
  });

  it("404s when the addon switches FlareStream meta off, or the builder fails", async () => {
    const b = builder();
    fake.tables = tables({ meta: [b] });
    const off = await setup({ meta: false });
    expect((await off.get("/meta/movie/tt0133093.json")).res.status).toBe(404);
    expect(b.build).not.toHaveBeenCalled();
    const failing = builder(() => {
      throw new Error("TMDB down");
    });
    fake.tables = tables({ meta: [failing] });
    const on = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await on.get("/meta/movie/tt0133093.json")).res.status).toBe(404);
    warn.mockRestore();
  });

  it("still sends fslib ids to the library", async () => {
    const b = builder();
    fake.tables = tables({ meta: [{ ...b, prefixes: ["fslib:"] }] });
    const { get } = await setup();
    // no library item with that key: the library answers 404, the builder is never asked
    expect((await get("/meta/movie/fslib:nothing.2000.json")).res.status).toBe(404);
    expect(b.build).not.toHaveBeenCalled();
  });
});
