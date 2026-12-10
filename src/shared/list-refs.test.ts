import { describe, expect, it } from "vite-plus/test";
import { browseSettingsSchema } from "./browse.ts";
import { listSlotProblem, parseListRef, sortProblem } from "./list-refs.ts";

describe("list references", () => {
  it("reads MDBList ids, user/slug and list links", () => {
    expect(parseListRef("mdblist", "12345", "movie")).toEqual({
      ok: true,
      ref: { source: "mdblist", list: "12345" },
    });
    expect(parseListRef("mdblist", " garycrawfordgc/latest-tv-shows ", "series")).toEqual({
      ok: true,
      ref: { source: "mdblist", list: "garycrawfordgc/latest-tv-shows" },
    });
    expect(
      parseListRef(
        "mdblist",
        "https://mdblist.com/lists/linaspuransen/top-watched-movies/",
        "movie",
      ),
    ).toEqual({ ok: true, ref: { source: "mdblist", list: "linaspuransen/top-watched-movies" } });
    for (const bad of [
      "https://example.com/lists/a/b",
      "https://mdblist.com/lists/a",
      "https://mdblist.com/lists/official/movies/x",
      "a/b/c",
      "not a list",
      "user/external",
    ]) {
      expect(parseListRef("mdblist", bad, "movie").ok, bad).toBe(false);
    }
  });

  it("reads TMDB list and collection ids or links; collections are movies only", () => {
    expect(
      parseListRef("tmdb-list", "https://www.themoviedb.org/list/8136-best", "series"),
    ).toEqual({ ok: true, ref: { source: "tmdb-list", id: 8136 } });
    expect(parseListRef("tmdb-collection", "10", "movie")).toEqual({
      ok: true,
      ref: { source: "tmdb-collection", id: 10 },
    });
    expect(
      parseListRef(
        "tmdb-collection",
        "https://www.themoviedb.org/collection/645-james-bond",
        "movie",
      ),
    ).toEqual({ ok: true, ref: { source: "tmdb-collection", id: 645 } });
    expect(parseListRef("tmdb-collection", "10", "series").ok).toBe(false);
    expect(parseListRef("tmdb-list", "https://www.themoviedb.org/collection/10", "movie").ok).toBe(
      false,
    );
    expect(parseListRef("tmdb-list", "0", "movie").ok).toBe(false);
  });

  it("keeps only whitelisted discover params for the type", () => {
    expect(
      parseListRef("tmdb-discover", "?with_genres=28|12&vote_count.gte=300&page=", "movie"),
    ).toEqual({
      ok: true,
      ref: { source: "tmdb-discover", params: { with_genres: "28|12", "vote_count.gte": "300" } },
    });
    expect(
      parseListRef(
        "tmdb-discover",
        "https://api.themoviedb.org/3/discover/tv?with_networks=213&sort_by=first_air_date.desc",
        "series",
      ),
    ).toEqual({
      ok: true,
      ref: {
        source: "tmdb-discover",
        params: { with_networks: "213", sort_by: "first_air_date.desc" },
      },
    });
    const wrongType = parseListRef("tmdb-discover", "with_networks=213", "movie");
    expect(wrongType).toEqual({
      ok: false,
      error: "Not allowed for movie discover: with_networks.",
    });
    expect(parseListRef("tmdb-discover", "api_key=x&with_genres=1", "movie").ok).toBe(false);
    expect(parseListRef("tmdb-discover", "with_genres=<script>", "movie").ok).toBe(false);
    expect(parseListRef("tmdb-discover", "", "movie").ok).toBe(false);
  });

  it("checks sorts per source", () => {
    expect(sortProblem("mdblist", "imdbrating.desc")).toBeNull();
    expect(sortProblem("mdblist", "rank")).toBeNull();
    expect(sortProblem("mdblist", "bogus")).not.toBeNull();
    expect(sortProblem("tmdb-collection", "release.desc")).toBeNull();
    expect(sortProblem("tmdb-list", "title")).not.toBeNull();
    expect(sortProblem("tmdb-list", undefined)).toBeNull();
    expect(
      listSlotProblem({ type: "movie", source: "mdblist", ref: "1", sort: "x" }),
    ).not.toBeNull();
  });
});

describe("browse settings slot validation", () => {
  const parse = (slots: unknown) => browseSettingsSchema.safeParse({ slots });

  it("accepts valid bindings", () => {
    const r = parse([
      { slot: 1, type: "movie", source: "tmdb-collection", ref: "10" },
      { slot: 1, type: "series", source: "mdblist", ref: "user/list", sort: "released.desc" },
    ]);
    expect(r.success).toBe(true);
  });

  it("rejects an unparseable reference at its path, with the reason", () => {
    const r = parse([{ slot: 2, type: "series", source: "tmdb-collection", ref: "10" }]);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["slots", 0, "ref"]);
    expect(r.error?.issues[0]?.message).toBe("TMDB collections hold movies only.");
  });

  it("rejects a slot bound twice for one type", () => {
    const r = parse([
      { slot: 3, type: "movie", source: "tmdb-list", ref: "1" },
      { slot: 3, type: "movie", source: "tmdb-list", ref: "2" },
    ]);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["slots", 1, "slot"]);
  });
});
