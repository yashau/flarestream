import { beforeEach, describe, expect, it } from "vite-plus/test";
import { FANART_LINK } from "../attribution.ts";
import { fakeCtx, freshIsolate, json, type Route } from "../enrich-fakes.ts";
import type { MetaDetail } from "../types.ts";
import { artEnricher } from "./enricher.ts";
import { FANART_BASE, slimFanart } from "./fanart.ts";
import { artLanguage, pickImage, type ArtImage } from "./pick.ts";

const FANART_KEY = "fanart-secret-0001";
const TMDB_KEY = "0123456789abcdef0123456789abcdef";
const CINEMETA = "https://v3-cinemeta.strem.io/meta/";
const TMDB = "https://api.themoviedb.org/3/";
const A = "https://assets.fanart.tv/fanart/";

const img = (url: string, lang: string, likes: number) => ({
  id: "1",
  url,
  lang,
  likes: String(likes),
});

const movieArt = {
  hdmovielogo: [img(`${A}logo-en.png`, "en", 5), img(`${A}logo-de.png`, "de", 1)],
  movielogo: [img(`${A}sd-logo.png`, "de", 9)],
  moviebackground: [img(`${A}bg-a.jpg`, "", 2), img(`${A}bg-b.jpg`, "", 7)],
  movieposter: [img(`${A}poster.jpg`, "en", 3)],
  hdmovieclearart: [img(`${A}clear.png`, "en", 1)],
};
const showArt = {
  hdtvlogo: [img(`${A}show-logo.png`, "en", 1)],
  showbackground: [img(`${A}show-bg.jpg`, "", 1)],
};

const MOVIE: MetaDetail = {
  id: "tmdb:603",
  type: "movie",
  name: "The Matrix",
  logo: "https://image.tmdb.org/t/p/w500/tmdb-logo.png",
  background: "https://image.tmdb.org/t/p/w1280/tmdb-bg.jpg",
  poster: "https://image.tmdb.org/t/p/w342/tmdb-poster.jpg",
};
const mq = { type: "movie" as const, id: "tmdb:603" };

beforeEach(freshIsolate);

describe("art picking", () => {
  const list: ArtImage[] = [
    { url: "en-low", lang: "en", rank: 1 },
    { url: "en-high", lang: "en", rank: 9 },
    { url: "fr", lang: "fr", rank: 5 },
    { url: "textless", lang: "00", rank: 50 },
  ];

  it("prefers the addon language, then English, then textless, most liked first", () => {
    expect(pickImage(list, "fr")).toBe("fr");
    expect(pickImage(list, "de")).toBe("en-high");
    expect(pickImage(list.slice(3), "de")).toBe("textless");
    expect(pickImage([], "en")).toBeUndefined();
  });

  it("picks English only when the addon asks for it", () => {
    expect(artLanguage({ language: "fr-FR", englishArtOnly: false })).toBe("fr");
    expect(artLanguage({ language: "fr-FR", englishArtOnly: true })).toBe("en");
  });

  it("keeps HD logos over SD ones and drops non-https urls", () => {
    const art = slimFanart(
      { ...movieArt, movieposter: [img("http://x/p.jpg", "en", 1)] },
      "movies",
    );
    expect(art?.logo.map((i) => i.url)).toEqual([`${A}logo-en.png`, `${A}logo-de.png`]);
    expect(art?.poster).toEqual([]);
    expect(slimFanart({ name: "nothing" }, "movies")).toBeNull();
  });
});

describe("art enricher", () => {
  it("uses fanart.tv logo and background (by TMDB id) in the addon language", async () => {
    const f = fakeCtx({
      keys: { fanart: FANART_KEY },
      settings: { language: "de-DE" },
      routes: { [`${FANART_BASE}/movies/603`]: () => json(movieArt) },
    });
    const out = await artEnricher.enrich(MOVIE, mq, f.ctx);
    expect(out.logo).toBe(`${A}logo-de.png`);
    expect(out.background).toBe(`${A}bg-b.jpg`);
    expect(out.poster).toBe(MOVIE.poster); // poster source defaults to TMDB
    expect(f.calls).toHaveLength(1);
    // fanart.tv art shown → its attribution link
    expect(out.links).toEqual([FANART_LINK]);
    expect(FANART_LINK).toEqual({
      name: "Artwork from fanart.tv",
      category: "Attribution",
      url: "https://fanart.tv",
    });
  });

  it("finds a series' TVDB id through Cinemeta", async () => {
    const f = fakeCtx({
      keys: { fanart: FANART_KEY },
      routes: {
        [CINEMETA]: () => json({ meta: { tvdb_id: "81189" } }),
        [`${FANART_BASE}/tv/81189`]: () => json(showArt),
      },
    });
    const show: MetaDetail = { id: "tt0903747", type: "series", name: "Breaking Bad" };
    const out = await artEnricher.enrich(show, { type: "series", id: "tt0903747" }, f.ctx);
    expect(out.logo).toBe(`${A}show-logo.png`);
    expect(out.background).toBe(`${A}show-bg.jpg`);
  });

  it("keeps the built meta's art when the addon prefers TMDB", async () => {
    const f = fakeCtx({
      keys: { fanart: FANART_KEY },
      settings: { art: { logo: "tmdb", background: "tmdb", poster: "tmdb" } },
      routes: { [FANART_BASE]: () => json(movieArt) },
    });
    expect(await artEnricher.enrich(MOVIE, mq, f.ctx)).toEqual(MOVIE);
    expect(f.calls).toHaveLength(0);
  });

  it("falls back to TMDB images when fanart.tv has nothing and the meta has no logo", async () => {
    const tmdbImages: Route = () =>
      json({
        logos: [
          { file_path: "/en.png", iso_639_1: "en", vote_average: 5 },
          { file_path: "/it.png", iso_639_1: "it", vote_average: 1 },
        ],
        backdrops: [{ file_path: "/bd.jpg", iso_639_1: null, vote_average: 5 }],
      });
    const f = fakeCtx({
      keys: { fanart: FANART_KEY, tmdb: TMDB_KEY },
      settings: { language: "it-IT" },
      routes: { [`${TMDB}movie/603/images`]: tmdbImages },
    });
    const bare: MetaDetail = { id: "tmdb:603", type: "movie", name: "The Matrix" };
    const out = await artEnricher.enrich(bare, mq, f.ctx);
    expect(out.logo).toBe("https://image.tmdb.org/t/p/w500/it.png");
    expect(out.background).toBe("https://image.tmdb.org/t/p/w1280/bd.jpg");
    expect(out.links).toBeUndefined(); // no fanart.tv image, no fanart.tv link
    expect(f.calls.map((u) => new URL(u).pathname)).toEqual([
      "/v3/movies/603",
      "/3/movie/603/images",
    ]);
  });

  it("keeps the meta as it was when fanart.tv fails", async () => {
    const f = fakeCtx({
      keys: { fanart: FANART_KEY },
      routes: { [FANART_BASE]: () => new Response("down", { status: 500 }) },
    });
    expect(await artEnricher.enrich(MOVIE, mq, f.ctx)).toEqual(MOVIE);
  });

  it("gives catalog previews a logo this isolate already knows, without a call", async () => {
    const f = fakeCtx({
      keys: { fanart: FANART_KEY },
      routes: { [FANART_BASE]: () => json(movieArt) },
    });
    const page = [{ id: "tmdb:603", type: "movie" as const, name: "The Matrix" }];
    expect(artEnricher.enrichPreviews?.(page, f.ctx)).toEqual(page);
    await artEnricher.enrich({ ...MOVIE, logo: undefined } as MetaDetail, mq, f.ctx);
    const calls = f.calls.length;
    expect(artEnricher.enrichPreviews?.(page, f.ctx)?.[0]?.logo).toBe(`${A}logo-en.png`);
    expect(f.calls).toHaveLength(calls);
  });
});
