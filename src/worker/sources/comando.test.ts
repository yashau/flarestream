import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { MediaMeta, MediaRequest } from "../core/types.ts";
import {
  buildComandoQueries,
  comandoReleaseTitle,
  normalizeComandoName,
  parseComandoPosts,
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

const TR = "&amp;tr=udp%3A%2F%2Ftracker.openbittorrent.com%3A80%2Fannounce";
/** magnet anchors as the posts write them (2026-12-10), with &amp; and dn in + / %xx form */
const anchor = (hash: string, dn?: string) =>
  `<p style="text-align: center;"><strong>WEB-DL 1080p Dual Áudio</strong> | 8.36 GB<br />\n<a class="customButton" href="magnet:?xt=urn:btih:${hash}${dn === undefined ? "" : `&amp;dn=${dn}`}${TR}" target="_blank">Download Magnet</a></p>\n`;
const post = (id: number, title: string, ...anchors: string[]): ComandoPost => ({
  id,
  title: { rendered: title },
  content: { rendered: `<p>Sinopse…</p>\n${anchors.join("")}` },
});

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
    expect(magnets).toEqual([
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
    expect(parseComandoPosts(odd)).toEqual([
      { infoHash: "51ca3ba90f04bf50394e9eb7e448ceea214d5ad6", name: "A 1999" },
    ]);
    expect(parseComandoPosts([])).toEqual([]);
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
    expect(Object.fromEntries(calls[0]?.url.searchParams ?? [])).toEqual({
      search: "Um Sonho de Liberdade",
      orderby: "relevance",
      per_page: "10",
      _fields: "id,title,content",
    });
    expect(calls[0]?.headers.get("user-agent")).toMatch(/^FlareStream/);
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
    const odd = testContext(() => json({ code: "rest_no_route" }));
    const err2 = await createSource(spec("comando"), odd.ctx)
      .search(movieMeta, movieReq, signal())
      .catch((e: unknown) => e);
    expect(String(err2)).toContain("odd answer");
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
