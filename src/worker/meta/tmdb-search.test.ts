import { describe, expect, it } from "vite-plus/test";
import { createTmdbSearch, pickHit, searchLanguage } from "./tmdb-search.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function fakeFetch(route: (url: URL) => Response) {
  const calls: URL[] = [];
  const fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    calls.push(url);
    return route(url);
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

describe("pickHit", () => {
  const hits = [
    { id: 1, title: "The Matrix Reloaded", release_date: "2003-05-15" },
    { id: 2, title: "The Matrix", original_title: "The Matrix", release_date: "1999-03-31" },
  ];
  it("prefers an exact (normalised) title, else a hit from the same year, else nothing", () => {
    expect(pickHit(hits, "the matrix", null)?.id).toBe(2);
    expect(pickHit(hits, "Matrix II", 2003)?.id).toBe(1);
    expect(pickHit(hits, "Matrix II", null)).toBeNull();
    expect(pickHit(hits, "Matrix II", 2010)).toBeNull();
  });
});

describe("createTmdbSearch", () => {
  it("searches with the year, reads the IMDb id and builds the poster URL", async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.pathname.endsWith("/search/movie")
        ? json({
            results: [
              { id: 603, title: "The Matrix", release_date: "1999-03-31", poster_path: "/p.jpg" },
            ],
          })
        : json({ imdb_id: "tt0133093" }),
    );
    const found = await createTmdbSearch("v3key", { fetch }).find("movie", "The Matrix", 1999);
    expect(found).toEqual({
      tmdbId: 603,
      imdbId: "tt0133093",
      name: "The Matrix",
      year: 1999,
      poster: "https://image.tmdb.org/t/p/w342/p.jpg",
    });
    expect(calls.map((u) => u.pathname)).toEqual(["/3/search/movie", "/3/movie/603/external_ids"]);
    expect(calls[0]?.searchParams.get("query")).toBe("The Matrix");
    expect(calls[0]?.searchParams.get("year")).toBe("1999");
    expect(calls[0]?.searchParams.get("api_key")).toBe("v3key");
  });

  it("tries once more without a (wrong) year, using first_air_date_year for series", async () => {
    const { fetch, calls } = fakeFetch((url) => {
      if (url.pathname.endsWith("/search/tv")) {
        return url.searchParams.has("first_air_date_year")
          ? json({ results: [] })
          : json({ results: [{ id: 1396, name: "Breaking Bad", first_air_date: "2008-01-20" }] });
      }
      return json({ imdb_id: null });
    });
    const found = await createTmdbSearch("v3key", { fetch }).find("series", "Breaking Bad", 2009);
    expect(found).toMatchObject({ tmdbId: 1396, imdbId: null, name: "Breaking Bad", year: 2008 });
    expect(
      calls.map((u) => `${u.pathname}?${u.searchParams.get("first_air_date_year") ?? ""}`),
    ).toEqual(["/3/search/tv?2009", "/3/search/tv?", "/3/tv/1396/external_ids?"]);
  });

  it("finds nothing without a convincing hit, and sends v4 tokens as a bearer header", async () => {
    const v4 = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ4In0.sig";
    const seen: string[] = [];
    const fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get("authorization") ?? "");
      return json({ results: [{ id: 5, title: "Something Else", release_date: "2001-01-01" }] });
    }) as typeof globalThis.fetch;
    expect(await createTmdbSearch(v4, { fetch }).find("movie", "Obscure Film", null)).toBeNull();
    expect(seen).toEqual([`Bearer ${v4}`]);
  });
});

describe("non-Latin titles", () => {
  it("searches Chinese and Cyrillic names in their language and shows the original name", async () => {
    expect(["侠探杰克", "Властелин колец", "Reacher"].map(searchLanguage)).toEqual([
      "zh-CN",
      "ru-RU",
      "en-US",
    ]);
    const { fetch, calls } = fakeFetch((url) =>
      url.pathname === "/3/search/tv"
        ? json({
            results: [
              {
                id: 108978,
                name: "侠探杰克",
                original_name: "Reacher",
                first_air_date: "2022-02-04",
                poster_path: "/r.jpg",
              },
            ],
          })
        : json({ imdb_id: "tt9288030" }),
    );
    const found = await createTmdbSearch("v3key", { fetch }).find("series", "侠探杰克", null);
    expect(found).toMatchObject({ imdbId: "tt9288030", name: "Reacher", year: 2022 });
    expect(calls[0]?.searchParams.get("language")).toBe("zh-CN");
  });

  it("takes TMDB's best hit when its whole title starts the searched one", () => {
    const xmen = [
      { id: 4, name: "X-Men", first_air_date: "1992-10-31" },
      { id: 5, name: "X-Men '97", first_air_date: "2024-03-20" },
    ];
    expect(pickHit(xmen, "X-Men The Animated Series", null)?.id).toBe(4);
    // not a lower-ranked hit, not a word cut in half, not against the searched year
    expect(
      pickHit([{ id: 9, title: "Other" }, ...xmen], "X-Men The Animated Series", null),
    ).toBeNull();
    expect(pickHit([{ id: 1, title: "Dun" }], "Dune Part Two", null)).toBeNull();
    expect(pickHit(xmen, "X-Men The Animated Series", 2001)).toBeNull();
  });

  it("matches titles that differ only in accents", () => {
    const hits = [{ id: 1, title: "Amélie", release_date: "2001-04-25" }];
    expect(pickHit(hits, "Amelie", null)?.id).toBe(1);
  });
});
