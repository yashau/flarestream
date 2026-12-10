import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { MediaMeta, MediaRequest } from "../core/types.ts";
import {
  buildComandoQueries,
  checkComandoAnswer,
  comandoMagnetTitle,
  comandoPostTitle,
  comandoReleaseTitle,
  normalizeComandoName,
  parseComandoPosts,
  type ComandoMagnet,
  type ComandoPost,
} from "./comando.ts";
import { json } from "./fetch-mock.ts";
import { createSource } from "./registry.ts";
import {
  movieMeta,
  movieReq,
  seriesMeta,
  seriesReq,
  signal,
  spec,
  testContext,
} from "./source-testing.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const HEX = "8cc4fdc2c777d1464d9043397309f45859b9297b";
const TR = "&amp;tr=udp%3A%2F%2Ftracker.openbittorrent.com%3A80%2Fannounce";
/** magnet anchors as the posts write them (2026-12-10), with &amp; and dn in + / %xx form */
const anchor = (hash: string, dn?: string, size = "") =>
  `<p style="text-align: center;"><strong>WEB-DL 1080p Dual Áudio (MKV)</strong>${size}<br />\n<a class="customButton" href="magnet:?xt=urn:btih:${hash}${dn === undefined ? "" : `&amp;dn=${dn}`}${TR}" target="_blank"><img src="https://comando1.com/botao.png" alt="MAGNET LINK" /></a></p>\n`;
/** the post's info block, as written before the links */
const INFO = (imdb: string) =>
  `<p><b>Tamanho:&nbsp;</b>1.14&nbsp;GB&nbsp;e 2.28&nbsp;GB<br />\n<b>IMDb:</b>&nbsp;<a href="http://www.imdb.com/title/${imdb}/" target="_blank">9.3</a><br /></p>\n`;
const post = (id: number, title: string, ...anchors: string[]): ComandoPost => ({
  id,
  title: { rendered: title },
  content: { rendered: `<p>Sinopse…</p>\n${anchors.join("")}` },
});
const onlyNames = (ms: ComandoMagnet[]) => ms.map(({ infoHash, name }) => ({ infoHash, name }));

/** trimmed real posts for "Matrix" (WordPress also returns unrelated films) */
const MATRIX_POSTS: ComandoPost[] = [
  post(
    205910,
    "Matrix: Resurrections Torrent (2022) Dual Áudio 5.1 / Dublado WEB-DL 720p | 1080p | 2160p 4K &#8211; Download",
    anchor(
      "0a728e8ecce149b80fea9282fa40ea065ed07748",
      "Matrix+Resurrections+2021+1080p+WEB-DL+DUAL+5.1",
    ),
  ),
  post(
    12286,
    "Matrix 1: &#8211; Dublado Bluray 720p &#8211; 1080p Dual Audio Torrent Download (1999)",
    anchor(
      "51ca3ba90f04bf50394e9eb7e448ceea214d5ad6",
      "Matrix+%281999%29+BDRip+bluray+720p+dublado+-+derew",
    ),
    anchor("8cc4fdc2c777d1464d9043397309f45859b9297b", "Matrix+%281999%29+Bluray+1080p+Dual+Audio"),
  ),
  post(
    209335,
    "Ambulância: Um Dia de Crime Torrent (2022) Dual Áudio / Dublado WEB-DL 1080p – Download",
    anchor(
      "KUCE357SXBZTBO4L6MCB4P7TICR5ZXVZ",
      "Ambulancia.Um.Dia.de.Crime.2022.1080p.WEB-DL.DDP5.1.Atmos.H264-CMRG.DUAL",
    ),
  ),
];
const SHAWSHANK_POSTS: ComandoPost[] = [
  post(
    5001,
    "Um Sonho de Liberdade Torrent (1994) Dual Áudio BluRay 1080p – Download",
    anchor(
      "2cb6121ef63451fdb9f8dbc251ae3f1279b59a94",
      "Um.Sonho.de.Liberdade.1994.DVDRip.Dublado.BR.AVI",
    ),
    // no dn: the post title names it
    anchor("516D953F47A205FDE0B6D54EB40FF11B284A76D8"),
  ),
];
const LAST_OF_US_POSTS: ComandoPost[] = [
  post(
    247114,
    "The Last of Us 2ª Temporada Torrent (2025) Dual Áudio 5.1 WEB-DL 1080p",
    anchor(
      "c1f127a22f8dd87ba99c0323022d82671d19cfde",
      "The.Last.of.Us.S02E01.1080p.WEB-DL.DUAL.5.1",
    ),
    anchor(
      "ea43cace9d0763ae27ac5192dee353d4c240650e",
      "The.Last.of.Us.S02E02.1080p.WEB-DL.DUAL.5.1",
    ),
  ),
  post(
    26724,
    "Breaking Bad Todas 1ª a 5ª Temporada Completa (2015) Bluray Ultra 1080p Dual Áudio – Download Torrent",
    anchor(
      "8BC586D090EABF47E46902BEC330697BF0D0C4F6",
      "Breaking+Bad+-+2%C2%AA+Temporada+%282009%29+720p+Dual+%C3%81udio+-+Douglasvip",
    ),
    anchor(
      "bbd4d315a00580f9cafd9c36f35165c83f13043c",
      "Breaking+Bad+1+Temporada+BDRip+blruay+720p+dublado+-+derew",
    ),
  ),
];

const shawshank: MediaMeta = {
  ...movieMeta,
  imdbId: "tt0111161",
  title: "The Shawshank Redemption",
  year: 1994,
  localTitles: { "pt-BR": "Um Sonho de Liberdade", "ru-RU": "Побег из Шоушенка" },
};
const lastOfUs: MediaMeta = {
  ...seriesMeta,
  imdbId: "tt3581920",
  title: "The Last of Us",
  year: 2023,
};
const lastOfUsReq: MediaRequest = { ...seriesReq, imdbId: "tt3581920", season: 2, episode: 1 };

describe("comando parsing", () => {
  it("reads every magnet with its dn, base32 and upper-case hashes normalized", () => {
    const magnets = parseComandoPosts([...MATRIX_POSTS, ...SHAWSHANK_POSTS]);
    expect(onlyNames(magnets)).toEqual([
      {
        infoHash: "0a728e8ecce149b80fea9282fa40ea065ed07748",
        name: "Matrix Resurrections 2021 1080p WEB-DL DUAL 5.1",
      },
      {
        infoHash: "51ca3ba90f04bf50394e9eb7e448ceea214d5ad6",
        name: "Matrix (1999) BDRip bluray 720p dublado - derew",
      },
      {
        infoHash: "8cc4fdc2c777d1464d9043397309f45859b9297b",
        name: "Matrix (1999) Bluray 1080p Dual Audio",
      },
      {
        infoHash: "55044df7f2b87330bb8bf3041e3ff340a3dcdeb9",
        name: "Ambulancia.Um.Dia.de.Crime.2022.1080p.WEB-DL.DDP5.1.Atmos.H264-CMRG.DUAL",
      },
      {
        infoHash: "2cb6121ef63451fdb9f8dbc251ae3f1279b59a94",
        name: "Um.Sonho.de.Liberdade.1994.DVDRip.Dublado.BR.AVI",
      },
      {
        infoHash: "516d953f47a205fde0b6d54eb40ff11b284a76d8",
        name: "Um Sonho de Liberdade (1994) Dual Áudio BluRay 1080p",
      },
    ]);
  });

  it("skips bad hashes, repeats and odd posts", () => {
    const odd = [
      post(
        1,
        "x",
        anchor("nothex", "Bad"),
        anchor("51ca3ba90f04bf50394e9eb7e448ceea214d5ad6", "A+1999"),
      ),
      post(2, "y", anchor("51CA3BA90F04BF50394E9EB7E448CEEA214D5AD6", "Same+1999")),
      { id: 3 },
      null as unknown as ComandoPost,
    ];
    expect(onlyNames(parseComandoPosts(odd))).toEqual([
      { infoHash: "51ca3ba90f04bf50394e9eb7e448ceea214d5ad6", name: "A 1999" },
    ]);
    expect(parseComandoPosts([])).toEqual([]);
  });

  it("reads the size written just before each magnet, not the post's size summary", () => {
    const p = post(
      7,
      "Ambulância: Um Dia de Crime Torrent (2022) Dual Áudio / Dublado WEB-DL 1080p – Download",
      INFO("tt4998632"),
      anchor("78bd625bebe666833eb70667aa250fd39f30f630", "A+2022", " | 2.73&nbsp;GB"),
      anchor("KUCE357SXBZTBO4L6MCB4P7TICR5ZXVZ", "B+2022", " | 8.36 GB"),
      anchor("e412b54ab53495c837b2d25bd60a1af0fdb02c4d", "C+2022", " 5.1 (1.68 GB)"),
      anchor("c217179889e060bb11190eaa2f55cd1298ec4a2c", "D+2022"),
    );
    const [a, b, c, d] = parseComandoPosts([p]);
    expect(a?.size?.bytes).toBe(2_730_000_000);
    expect(b?.size?.bytes).toBe(8_360_000_000);
    expect(b?.size?.tolerance).toBeGreaterThan(0);
    expect(c?.size?.bytes).toBe(1_680_000_000);
    // "Tamanho: 1.14 GB e 2.28 GB" earlier in the post is not this magnet's size
    expect(d?.size ?? null).toBeNull();
    expect(a?.imdbIds).toEqual(["tt4998632"]);
    expect(a?.postTitle).toBe("Ambulância: Um Dia de Crime");
  });

  it("takes the post's own title from its heading", () => {
    expect(
      comandoPostTitle(
        "Um Sonho de Liberdade Torrent &#8211; BluRay 720p e 1080p Dual Áudio 5.1 Download (1994)",
      ),
    ).toBe("Um Sonho de Liberdade");
    expect(comandoPostTitle("Breaking Bad 2ª Temporada – BluRay Rip 720p Dublado")).toBe(
      "Breaking Bad",
    );
    expect(comandoPostTitle("Matrix 1: &#8211; Dublado Bluray 720p")).toBe("Matrix 1");
    expect(comandoPostTitle(undefined)).toBe("");
  });

  it("turns Portuguese season words into Sxx and marks Dual as Portuguese", () => {
    expect(
      normalizeComandoName("Breaking Bad - 2ª Temporada (2009) 720p Dual Áudio - Douglasvip"),
    ).toBe("Breaking Bad - S02 (2009) 720p Dual Áudio - Douglasvip PT-BR");
    expect(normalizeComandoName("Breaking Bad 1 Temporada BDRip 720p dublado")).toBe(
      "Breaking Bad S01 BDRip 720p dublado",
    );
    expect(normalizeComandoName("Breaking Bad Todas 1ª a 5ª Temporada Completa")).toBe(
      "Breaking Bad Todas S01-S05 Completa",
    );
    expect(normalizeComandoName("Show.S01E01.1080p.WEB-DL.DUAL.PT-BR")).toBe(
      "Show.S01E01.1080p.WEB-DL.DUAL.PT-BR",
    );
  });
});

describe("comando matching", () => {
  it("keeps only names for the requested film and year", () => {
    const keep = parseComandoPosts(MATRIX_POSTS)
      .map((m) => comandoReleaseTitle(m.name, movieMeta, movieReq, ["Matrix"]))
      .filter((t) => t !== null);
    expect(keep).toEqual([
      "Matrix (1999) BDRip bluray 720p dublado - derew",
      "Matrix (1999) Bluray 1080p Dual Audio PT-BR",
    ]);
  });

  it("renames names that use the Portuguese title", () => {
    const pt = ["Um Sonho de Liberdade"];
    expect(
      comandoReleaseTitle(
        "Um.Sonho.de.Liberdade.1994.DVDRip.Dublado.BR.AVI",
        shawshank,
        movieReq,
        pt,
      ),
    ).toBe("The Shawshank Redemption 1994.DVDRip.Dublado.BR.AVI");
    expect(
      comandoReleaseTitle(
        "[comando1.com] Um Sonho de Liberdade 1994 [720p]",
        shawshank,
        movieReq,
        pt,
      ),
    ).toBe("The Shawshank Redemption 1994 [720p]");
    // wrong year, or a sequel number, is not the requested film
    expect(
      comandoReleaseTitle("Um Sonho de Liberdade 2011 720p", shawshank, movieReq, pt),
    ).toBeNull();
    expect(
      comandoReleaseTitle("Um Sonho de Liberdade 2 1994 720p", shawshank, movieReq, pt),
    ).toBeNull();
  });

  it("a post linking the requested IMDb id lends its title; one linking another is skipped", () => {
    // the admin test sample: no TMDB translation, release names only in Portuguese
    const noPt: MediaMeta = { ...shawshank, localTitles: {} };
    const req = { ...movieReq, imdbId: "tt0111161" };
    const linked = parseComandoPosts([
      post(
        50854,
        "Um Sonho de Liberdade Torrent – BluRay 720p e 1080p Dual Áudio 5.1 Download (1994)",
        INFO("tt0111161"),
        anchor(
          "CDEA2E3CEBA8555F8DADE56521E9479FDFE71F3C",
          "Um+Sonho+de+Liberdade+720p+%281994%29+Dual+%C3%81udio+BluRay+5.1+--+By-+Lucas+Firmo",
        ),
      ),
    ]);
    expect(linked.map((m) => comandoMagnetTitle(m, noPt, req, []))).toEqual([
      "The Shawshank Redemption 720p (1994) Dual Áudio BluRay 5.1 -- By- Lucas Firmo PT-BR",
    ]);
    // without the link the Portuguese name cannot be told apart from another film
    const unlinked = linked.map((m) => ({ ...m, imdbIds: [] }));
    expect(unlinked.map((m) => comandoMagnetTitle(m, noPt, req, []))).toEqual([null]);
    // a post about another title is skipped even when a name would match
    const other = parseComandoPosts([
      post(1, "Matrix 3 Torrent (2003)", INFO("tt0242653"), anchor(HEX, "Matrix+%281999%29+1080p")),
    ]);
    expect(other.map((m) => comandoMagnetTitle(m, movieMeta, movieReq, []))).toEqual([null]);
    const right = parseComandoPosts([
      post(2, "Matrix Torrent (1999)", INFO("tt0133093"), anchor(HEX, "Matrix+%281999%29+1080p")),
    ]);
    expect(right.map((m) => comandoMagnetTitle(m, movieMeta, movieReq, []))).toEqual([
      "Matrix (1999) 1080p",
    ]);
  });

  it("series: the episode or a pack of its season", () => {
    const names = parseComandoPosts(LAST_OF_US_POSTS).map((m) =>
      comandoReleaseTitle(m.name, lastOfUs, lastOfUsReq, []),
    );
    expect(names).toEqual(["The.Last.of.Us.S02E01.1080p.WEB-DL.DUAL.5.1 PT-BR", null, null, null]);
    const bb = parseComandoPosts(LAST_OF_US_POSTS).map((m) =>
      comandoReleaseTitle(m.name, seriesMeta, seriesReq, []),
    );
    expect(bb).toEqual([
      null,
      null,
      "Breaking Bad - S02 (2009) 720p Dual Áudio - Douglasvip PT-BR",
      null,
    ]);
  });
});

describe("comando queries", () => {
  it("Portuguese title first, then the English one, deduplicated", () => {
    expect(buildComandoQueries(shawshank)).toEqual([
      "Um Sonho de Liberdade",
      "The Shawshank Redemption",
    ]);
    expect(buildComandoQueries({ ...movieMeta, localTitles: { "pt-BR": "Matrix" } })).toEqual([
      "Matrix",
      "The Matrix",
    ]);
    expect(buildComandoQueries({ ...seriesMeta, localTitles: { "pt-PT": "Ruptura" } })).toEqual([
      "Ruptura",
      "Breaking Bad",
    ]);
    expect(buildComandoQueries(movieMeta)).toEqual(["The Matrix"]);
  });
});

describe("comando source", () => {
  it("calls the WordPress search, keeps matching magnets, caches answers", async () => {
    const { ctx, calls } = testContext((req) =>
      req.url.searchParams.get("search") === "Um Sonho de Liberdade"
        ? json(SHAWSHANK_POSTS)
        : json(MATRIX_POSTS),
    );
    const source = createSource(spec("comando", { url: "https://comando.example/" }), ctx);
    const res = await source.search(shawshank, movieReq, signal());
    expect(calls.map((c) => `${c.url.origin}${c.url.pathname}`)).toEqual([
      "https://comando.example/wp-json/wp/v2/posts",
      "https://comando.example/wp-json/wp/v2/posts",
    ]);
    // both titles are searched in parallel, so the requests may go out in either order
    expect(new Set(calls.map((c) => c.url.searchParams.get("search")))).toEqual(
      new Set(["Um Sonho de Liberdade", "The Shawshank Redemption"]),
    );
    const pt = calls.find((c) => c.url.searchParams.get("search") === "Um Sonho de Liberdade");
    expect(Object.fromEntries(pt?.url.searchParams ?? [])).toEqual({
      search: "Um Sonho de Liberdade",
      orderby: "relevance",
      per_page: "10",
      _fields: "id,title,content",
    });
    for (const c of calls) expect(c.headers.get("user-agent")).toMatch(/^FlareStream/);
    expect(res).toEqual([
      {
        infoHash: "2cb6121ef63451fdb9f8dbc251ae3f1279b59a94",
        title: "The Shawshank Redemption 1994.DVDRip.Dublado.BR.AVI",
        sizeBytes: null,
        seeders: null,
        origin: "Comando",
        magnet: null,
        downloadUrl: null,
      },
      expect.objectContaining({
        infoHash: "516d953f47a205fde0b6d54eb40ff11b284a76d8",
        title: "The Shawshank Redemption (1994) Dual Áudio BluRay 1080p PT-BR",
      }),
    ]);
    await source.search(shawshank, movieReq, signal());
    expect(calls).toHaveLength(2);
  });

  it("no posts: no results; default URL", async () => {
    const { ctx, calls } = testContext(() => json([]));
    expect(await createSource(spec("comando"), ctx).search(movieMeta, movieReq, signal())).toEqual(
      [],
    );
    expect(calls[0]?.url.origin).toBe("https://comando1.com");
  });

  it("throws readable errors without the query", async () => {
    const { ctx } = testContext(() => new Response("bad gateway", { status: 502 }));
    const err = await createSource(spec("comando"), ctx)
      .search(movieMeta, movieReq, signal())
      .then(
        () => "no error",
        (e: unknown) => (e instanceof Error ? e.message : "not an Error"),
      );
    expect(err).toContain("HTTP 502");
    expect(err).toContain("comando1.com");
    expect(err).not.toContain("Matrix");
    expect(err).not.toContain("wp-json");
  });

  it("an answer that is not WordPress posts is an error, not zero results", async () => {
    const fail = async (res: () => Response) => {
      const { ctx } = testContext(res);
      return createSource(spec("comando"), ctx)
        .search(movieMeta, movieReq, signal())
        .then(
          () => "no error",
          (e: unknown) => (e instanceof Error ? e.message : "not an Error"),
        );
    };
    expect(await fail(() => json({ code: "rest_no_route" }))).toContain(
      "comando1.com sent an unexpected answer",
    );
    expect(await fail(() => new Response("", { status: 200 }))).toContain("an empty answer");
    expect(await fail(() => json([{ id: 1, title: { rendered: "x" } }]))).toContain(
      "posts without content",
    );
    // an interstitial page served with 200
    expect(
      await fail(() => new Response("<html>Just a moment...</html>", { status: 200 })),
    ).toContain("invalid JSON");
    expect(checkComandoAnswer([], "C", "h")).toEqual([]);
  });

  it("films without a Portuguese title: the post's IMDb link identifies it; sizes kept", async () => {
    const posts = [
      post(
        50854,
        "Um Sonho de Liberdade Torrent – BluRay 720p e 1080p Dual Áudio 5.1 Download (1994)",
        INFO("tt0111161"),
        anchor(
          "e7edc59ebbd7fb729ab4b0c660467f616279e8a8",
          "Um+Sonho+de+Liberdade+1080p+%281994%29+Dual+%C3%81udio+BluRay+5.1",
          " | 2.28 GB",
        ),
      ),
    ];
    const { ctx, calls } = testContext(() => json(posts));
    const noPt: MediaMeta = { ...shawshank, localTitles: {} };
    const res = await createSource(spec("comando"), ctx).search(
      noPt,
      { ...movieReq, imdbId: "tt0111161" },
      signal(),
    );
    expect(calls.map((c) => c.url.searchParams.get("search"))).toEqual([
      "The Shawshank Redemption",
    ]);
    expect(res).toEqual([
      {
        infoHash: "e7edc59ebbd7fb729ab4b0c660467f616279e8a8",
        title: "The Shawshank Redemption 1080p (1994) Dual Áudio BluRay 5.1 PT-BR",
        sizeBytes: 2_280_000_000,
        sizeTolerance: expect.any(Number),
        seeders: null,
        origin: "Comando",
        magnet: null,
        downloadUrl: null,
      },
    ]);
  });

  it("a refusal (403) pauses the site: later searches make no request", async () => {
    const { ctx, calls } = testContext(() => new Response("blocked", { status: 403 }));
    const source = createSource(spec("comando"), ctx);
    expect(
      String(await source.search(movieMeta, movieReq, signal()).catch((e: unknown) => e)),
    ).toContain("HTTP 403");
    expect(calls).toHaveLength(1);
    await source.search(shawshank, movieReq, signal()).catch(() => null);
    expect(calls).toHaveLength(1);
  });
});
