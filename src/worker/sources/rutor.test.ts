import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { MediaMeta } from "../core/types.ts";
import { createSource } from "./registry.ts";
import { buildRutorQueries, parseRutorPage, rutorReleaseTitle } from "./rutor.ts";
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

const TRACKERS = "&dn=rutor.info&tr=udp://opentor.net:6969&tr=http://retracker.local/announce";
const HEAD =
  '<div id="index"><b>Страницы:  1</b> Результатов поиска 62 (max. 2000)<table width="100%"><tr class="backgr"><td width="10px">Добавлен</td><td colspan="2">Название</td><td width="1px">Размер</td><td width="1px">Пиры</td></tr>';
const TAIL = "</table><b>Страницы: </b></div>";
/** a real result row (2026-12-10), trimmed to one line; comments: the optional count cell */
function row(o: {
  cls?: string;
  hash: string;
  title: string;
  size: string;
  seeders: string;
  comments?: number;
}): string {
  const magnet = o.hash
    ? `<a href="magnet:?xt=urn:btih:${o.hash}${TRACKERS}"><img src="//cdnbunny.org/i/m.png" alt="M" /></a>`
    : "";
  const titleCell =
    o.comments === undefined
      ? `<td colspan = "2"><a class="downgif" href="//d.rutor.info/download/1084240"><img src="//cdnbunny.org/i/d.gif" alt="D" /></a>${magnet}\n<a href="/torrent/1084240/slug">${o.title} </a></td> `
      : `<td ><a class="downgif" href="//d.rutor.info/download/928541"><img src="//cdnbunny.org/i/d.gif" alt="D" /></a>${magnet}\n<a href="/torrent/928541/slug">${o.title} </a></td> <td align="right">${o.comments}<img src="//cdnbunny.org/i/com.gif" alt="C" /></td>`;
  return `<tr class="${o.cls ?? "gai"}"><td>06&nbsp;Май&nbsp;26</td>${titleCell}\n<td align="right">${o.size}</td><td align="center"><span class="green"><img src="//cdnbunny.org/t/arrowup.gif" alt="S" />&nbsp;${o.seeders}</span>&nbsp;<img src="//cdnbunny.org/t/arrowdown.gif" alt="L" /><span class="red">&nbsp;29</span></td></tr> `;
}
const MATRIX = row({
  hash: "61065ea115b7cc3e8db9fb5ab1f6f327f08bd1c9",
  title: "Матрица / The Matrix (1999) UHD WEB-DL 2160p | 4K | HDR | Dolby Vision Profile 8 | D",
  size: "18.45&nbsp;GB",
  seeders: "25",
});
const TRILOGY = row({
  cls: "tum",
  hash: "ca4d5d78511af4bad6fe68a865a59c18939151db",
  title:
    "Матрица: Трилогия / The Matrix: Trilogy (1999-2003) HD-DVDRip-HEVC 1080p от RIPS CLUB | D, P, P2, A, L2, L1",
  size: "42.85&nbsp;GB",
  seeders: "22",
  comments: 12,
});
const QUADROLOGY = row({
  cls: "tum",
  hash: "f99edb3d16451a80283463eda2a9e8ea1fccacc9",
  title:
    "Матрица. Квадрология / The Matrix. Quadrology / 1999-2021 / UHD BDRemux 2160p | 4K | HDR | Dolby Vision Profile 8 | D",
  size: "265.94&nbsp;GB",
  seeders: "13",
  comments: 5,
});
const BRAT = row({
  hash: "ff67c129ecb613859a3f6852240908389b1949a1",
  title: "Брат (1997) WEB-DL 1080p",
  size: "5.38&nbsp;GB",
  seeders: "15",
  comments: 4,
});
const NO_MAGNET = row({
  hash: "",
  title: "Без магнита (2000) DVDRip",
  size: "1&nbsp;GB",
  seeders: "1",
});
const page = (...rows: string[]) => `<html><body>${HEAD}${rows.join("\n")}${TAIL}</body></html>`;
const EMPTY = page().replace("Результатов поиска 62", "Результатов поиска 0");

const matrixRu: MediaMeta = {
  ...movieMeta,
  localTitles: { "ru-RU": "Матрица", "pt-BR": "Matrix" },
};
const brother: MediaMeta = {
  ...movieMeta,
  imdbId: "tt0118767",
  title: "Brother",
  year: 1997,
  localTitles: { "ru-RU": "Брат" },
};

describe("rutor page parsing", () => {
  it("reads magnet, title, size and seeders, with or without the comment cell", () => {
    const rows = parseRutorPage(page(MATRIX, TRILOGY, NO_MAGNET, QUADROLOGY));
    expect(rows.map((r) => [r.infoHash, r.seeders, r.size?.bytes])).toEqual([
      ["61065ea115b7cc3e8db9fb5ab1f6f327f08bd1c9", 25, 18_450_000_000],
      ["ca4d5d78511af4bad6fe68a865a59c18939151db", 22, 42_850_000_000],
      ["f99edb3d16451a80283463eda2a9e8ea1fccacc9", 13, 265_940_000_000],
    ]);
    expect(rows[0]?.title).toBe(
      "Матрица / The Matrix (1999) UHD WEB-DL 2160p | 4K | HDR | Dolby Vision Profile 8 | D",
    );
    // "42.85 GB" is rounded and may be GiB: the size carries a margin
    expect(rows[1]?.size?.tolerance).toBeGreaterThan(0.85 * 2 ** 30);
  });

  it("reads base32 magnets and decodes entities in titles", () => {
    const base32 = MATRIX.replace(
      "61065ea115b7cc3e8db9fb5ab1f6f327f08bd1c9",
      "MEDF5IIVW7GD5DNZ7NNLD5XTE7YIXUOJ",
    ).replace("The Matrix", "Dom &amp; Co&nbsp;Matrix");
    const [r] = parseRutorPage(page(base32));
    expect(r?.infoHash).toBe("61065ea115b7cc3e8db9fb5ab1f6f327f08bd1c9");
    expect(r?.title).toContain("Dom & Co Matrix (1999)");
  });

  it("a page without results gives nothing", () => {
    expect(parseRutorPage(EMPTY)).toEqual([]);
    expect(parseRutorPage("<html>maintenance</html>")).toEqual([]);
  });
});

describe("rutor release titles", () => {
  const ru = ["Матрица"];
  it("keeps the English part and adds RUS", () => {
    expect(
      rutorReleaseTitle(
        "Матрица / The Matrix (1999) UHD WEB-DL 2160p | 4K | HDR | D",
        "The Matrix",
        ru,
      ),
    ).toBe("The Matrix (1999) UHD WEB-DL 2160p | 4K | HDR | D RUS");
    expect(
      rutorReleaseTitle(
        "Матрица. Квадрология / The Matrix. Quadrology / 1999-2021 / UHD BDRemux 2160p | D",
        "The Matrix",
        ru,
      ),
    ).toBe("The Matrix. Quadrology 1999-2021 UHD BDRemux 2160p | D RUS");
    expect(
      rutorReleaseTitle(
        "Во все тяжкие [S02] / Breaking Bad [S02] (2009) BDRip от HELLYWOOD",
        "Breaking Bad",
        [],
      ),
    ).toBe("Breaking Bad [S02] (2009) BDRip от HELLYWOOD RUS");
  });

  it("renames a Russian-only title that is the requested one, else keeps it", () => {
    expect(rutorReleaseTitle("Брат (1997) WEB-DL 1080p", "Brother", ["Брат"])).toBe(
      "Brother (1997) WEB-DL 1080p RUS",
    );
    expect(rutorReleaseTitle("Брат 2 (2000) WEB-DL 1080p", "Brother", ["Брат"])).toBe(
      "Брат 2 (2000) WEB-DL 1080p RUS",
    );
  });

  it("turns Russian season words into S02", () => {
    expect(
      rutorReleaseTitle(
        "Во все тяжкие / Breaking Bad [Сезон 2] (2009) BDRip от HQCLUB",
        "Breaking Bad",
        [],
      ),
    ).toBe("Breaking Bad [S02] (2009) BDRip от HQCLUB RUS");
  });

  it("language tags follow the audio list", () => {
    const tags = (t: string) =>
      rutorReleaseTitle(`Фильм / Film (2020) WEB-DL 1080p | ${t}`, "Film", []).replace(
        "Film (2020) WEB-DL 1080p | ",
        "",
      );
    expect(tags("Sub")).toBe("Sub");
    expect(tags("Original | Sub Rus, Eng")).toBe("Original | Sub Rus, Eng ENG");
    expect(tags("D, P | Original Eng")).toBe("D, P | Original Eng RUS ENG");
    expect(tags("LostFilm")).toBe("LostFilm RUS");
  });
});

describe("rutor queries", () => {
  it("films: Russian title + year, English title + year", () => {
    expect(buildRutorQueries(matrixRu, movieReq)).toEqual(["Матрица 1999", "The Matrix 1999"]);
    // no translation: a Cyrillic alias, else English only
    expect(buildRutorQueries({ ...movieMeta, aliases: ["Матрица"] }, movieReq)).toEqual([
      "Матрица 1999",
      "The Matrix 1999",
    ]);
    expect(buildRutorQueries(movieMeta, movieReq)).toEqual(["The Matrix 1999"]);
  });

  it("series: Russian title, English title, English title + season", () => {
    const meta = { ...seriesMeta, localTitles: { "ru-RU": "Во все тяжкие" } };
    expect(buildRutorQueries(meta, seriesReq)).toEqual([
      "Во все тяжкие",
      "Breaking Bad",
      "Breaking Bad S02",
    ]);
  });
});

describe("rutor source", () => {
  it("searches the path with the encoded query, maps results, caches answers", async () => {
    const { ctx, calls } = testContext((req) =>
      req.url.pathname.endsWith(encodeURIComponent("Брат 1997"))
        ? new Response(page(BRAT))
        : new Response(EMPTY),
    );
    const source = createSource(spec("rutor", { url: "https://rutor.example/" }), ctx);
    const res = await source.search(brother, movieReq, signal());
    // both titles are searched in parallel, so the requests may go out in either order
    const urls = calls.map((c) => `${c.url.origin}${decodeURIComponent(c.url.pathname)}`);
    expect(urls).toHaveLength(2);
    expect(new Set(urls)).toEqual(
      new Set([
        "https://rutor.example/search/0/0/100/2/Брат 1997",
        "https://rutor.example/search/0/0/100/2/Brother 1997",
      ]),
    );
    for (const c of calls) expect(c.headers.get("user-agent")).toMatch(/^FlareStream/);
    expect(res).toEqual([
      {
        infoHash: "ff67c129ecb613859a3f6852240908389b1949a1",
        title: "Brother (1997) WEB-DL 1080p RUS",
        sizeBytes: 5_380_000_000,
        sizeTolerance: expect.any(Number),
        seeders: 15,
        origin: "Rutor",
        magnet: null,
        downloadUrl: null,
      },
    ]);
    await source.search(brother, movieReq, signal());
    expect(calls).toHaveLength(2);
  });

  it("dedupes the same torrent found by both queries; default URL", async () => {
    const { ctx, calls } = testContext(() => new Response(page(MATRIX, TRILOGY)));
    const res = await createSource(spec("rutor"), ctx).search(matrixRu, movieReq, signal());
    expect(calls[0]?.url.origin).toBe("https://rutor.info");
    expect(res.map((r) => r.title)).toEqual([
      "The Matrix (1999) UHD WEB-DL 2160p | 4K | HDR | Dolby Vision Profile 8 | D RUS",
      "The Matrix: Trilogy (1999-2003) HD-DVDRip-HEVC 1080p от RIPS CLUB | D, P, P2, A, L2, L1 RUS",
    ]);
  });

  it("one failed query still gives the other's results; all failed throws readably", async () => {
    const half = testContext((req) =>
      req.url.pathname.includes("Matrix")
        ? new Response(page(MATRIX))
        : new Response("", { status: 404 }),
    );
    const ok = await createSource(spec("rutor"), half.ctx).search(matrixRu, movieReq, signal());
    expect(ok).toHaveLength(1);

    const { ctx } = testContext(() => new Response("oops", { status: 404 }));
    const err = await createSource(spec("rutor"), ctx)
      .search(matrixRu, movieReq, signal())
      .then(
        () => "no error",
        (e: unknown) => (e instanceof Error ? e.message : "not an Error"),
      );
    expect(err).toContain("HTTP 404");
    expect(err).toContain("rutor.info");
    expect(err).not.toContain("search");
    expect(err).not.toContain("1999");
  });

  it("a refusal (429) pauses the site: no retry, later searches skip it", async () => {
    const { ctx, calls } = testContext(
      () => new Response("slow down", { status: 429, headers: { "retry-after": "120" } }),
    );
    const source = createSource(spec("rutor"), ctx);
    const err = await source.search(movieMeta, movieReq, signal()).catch((e: unknown) => e);
    expect(String(err)).toContain("HTTP 429");
    expect(calls).toHaveLength(1);
    const again = await source.search(brother, movieReq, signal()).catch((e: unknown) => e);
    expect(String(again)).toContain("HTTP 429");
    expect(calls).toHaveLength(1);
  });
});
