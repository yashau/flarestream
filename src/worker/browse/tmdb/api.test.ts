import { describe, expect, it, vi } from "vite-plus/test";
import { createTmdbApi, tmdbImage } from "./api.ts";

const V4 = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln";

/** the tested client always passes a string URL ("" if not) */
const urlOf = (input: unknown) => (typeof input === "string" ? input : "");

function jsonFetch(status: number, body: unknown) {
  return vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
}

describe("TMDB api", () => {
  it("sends a v3 key as api_key and drops empty params", async () => {
    const f = jsonFetch(200, { results: [1] });
    const api = createTmdbApi(" v3-key ", { fetch: f });
    const out = await api.get<{ results: number[] }>("/trending/movie/week", {
      language: "en-US",
      page: 2,
      region: null,
      with_genres: undefined,
    });
    expect(out).toEqual({ results: [1] });
    const url = new URL(urlOf(f.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/3/trending/movie/week");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      language: "en-US",
      page: "2",
      api_key: "v3-key",
    });
  });

  it("sends a v4 token as a bearer header, never in the URL", async () => {
    const f = jsonFetch(200, {});
    await createTmdbApi(V4, { fetch: f }).get("/movie/1");
    const [input, init] = f.mock.calls[0] ?? [];
    expect(urlOf(input)).toContain("/3/movie/1");
    expect(urlOf(input)).not.toContain(V4);
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${V4}`);
  });

  it("answers null on 404 and hides the key on 401", async () => {
    expect(await createTmdbApi("k", { fetch: jsonFetch(404, {}) }).get("/movie/0")).toBeNull();
    const err = await createTmdbApi("secret-key-1", { fetch: jsonFetch(401, {}), retries: 0 })
      .get("/movie/1")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("TMDB rejected the API key (401)");
  });

  it("builds image urls", () => {
    expect(tmdbImage("/a.jpg", "w342")).toBe("https://image.tmdb.org/t/p/w342/a.jpg");
    expect(tmdbImage(null, "w342")).toBeUndefined();
  });
});
