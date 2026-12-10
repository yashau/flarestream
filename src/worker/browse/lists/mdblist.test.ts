import { describe, expect, it } from "vite-plus/test";
import { HttpError } from "../../lib/http.ts";
import { MDBLIST_PAGE_SIZE, mdblistItemsUrl, mdblistPage, mdblistPreview } from "./mdblist.ts";
import { testCtx } from "./test-ctx.ts";

const KEY = "mdb-secret-key-1";
const ITEMS = [
  {
    id: 603,
    title: "The Matrix",
    imdb_id: "tt0133093",
    mediatype: "movie",
    release_year: 1999,
    poster: "https://image.tmdb.org/t/p/w500/m.jpg",
  },
  { id: 604, title: "No Imdb", imdb_id: null, mediatype: "movie", release_year: 2003 },
  { id: 9, title: "Adult", imdb_id: "tt9", mediatype: "movie", adult: 1 },
  { id: null, title: "Nothing", imdb_id: "", mediatype: "movie" },
];

describe("MDBList list pages", () => {
  it("builds the items URL with paging, type, sort and the key", () => {
    const url = new URL(mdblistItemsUrl("user/my list", "series", 100, "imdbrating.desc", KEY));
    expect(url.origin + url.pathname).toBe("https://api.mdblist.com/lists/user/my%20list/items");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      limit: String(MDBLIST_PAGE_SIZE),
      offset: "100",
      mediatype: "show",
      unified: "true",
      append_to_response: "genres,poster",
      sort: "imdbrating",
      order: "desc",
      apikey: KEY,
    });
  });

  it("maps items to tt ids (tmdb: when none), keeps adult titles out, and caches the page", async () => {
    const t = testCtx((u) => (u.pathname === "/lists/12345/items" ? ITEMS : undefined), {
      keys: { mdblist: KEY },
    });
    const metas = await mdblistPage("12345", "movie", 0, undefined, t.ctx);
    expect(metas).toEqual([
      {
        id: "tt0133093",
        type: "movie",
        name: "The Matrix",
        poster: "https://image.tmdb.org/t/p/w500/m.jpg",
        releaseInfo: "1999",
      },
      { id: "tmdb:604", type: "movie", name: "No Imdb", releaseInfo: "2003" },
    ]);
    // subrequests per page: one, then none for 6 h
    expect(t.urls).toHaveLength(1);
    await mdblistPage("12345", "movie", 0, undefined, t.ctx);
    expect(t.urls).toHaveLength(1);
  });

  it("reads the split movies/shows answer too", async () => {
    const t = testCtx(
      () => ({ movies: [], shows: [{ title: "Show", imdb_id: "tt1", mediatype: "show" }] }),
      { keys: { mdblist: KEY } },
    );
    const metas = await mdblistPage("1", "series", 0, undefined, t.ctx);
    expect(metas.map((m) => m.id)).toEqual(["tt1"]);
    expect(metas[0]?.poster).toBe("https://images.metahub.space/poster/small/tt1/img");
  });

  it("is empty without a key and never calls out", async () => {
    const t = testCtx(() => ITEMS);
    expect(await mdblistPage("12345", "movie", 0, undefined, t.ctx)).toEqual([]);
    expect(t.urls).toHaveLength(0);
  });

  it("does not put the key in error messages", async () => {
    const t = testCtx(() => new Response("bad key", { status: 403 }), { keys: { mdblist: KEY } });
    const err = await mdblistPage("1", "movie", 0, undefined, t.ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(String((err as Error).message)).not.toContain(KEY);
  });

  it("pages over the filtered list: no repeats or gaps when adult titles are left out", async () => {
    const block0 = Array.from({ length: 100 }, (_, i) => ({
      title: `M${i}`,
      imdb_id: `tt${i}`,
      mediatype: "movie",
      adult: i === 5 ? 1 : 0,
    }));
    const block1 = Array.from({ length: 50 }, (_, i) => ({
      title: `M${100 + i}`,
      imdb_id: `tt${100 + i}`,
      mediatype: "movie",
    }));
    const t = testCtx((u) => (u.searchParams.get("offset") === "0" ? block0 : block1), {
      keys: { mdblist: KEY },
    });
    const first = await mdblistPage("1", "movie", 0, undefined, t.ctx);
    const second = await mdblistPage("1", "movie", first.length, undefined, t.ctx);
    const ids = [...first, ...second].map((m) => m.id);
    expect(first).toHaveLength(100);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(149);
    expect(ids).not.toContain("tt5");
    // two blocks fetched once each; the second page re-reads both from the cache
    expect(t.urls.map((u) => u.searchParams.get("offset"))).toEqual(["0", "100"]);
  });

  it("drops items of the other type", () => {
    expect(mdblistPreview({ title: "S", imdb_id: "tt1", mediatype: "show" }, "movie")).toBeNull();
  });
});
