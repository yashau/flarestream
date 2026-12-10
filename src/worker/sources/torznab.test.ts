import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { mockFetch, type RecordedRequest } from "./fetch-mock.ts";
import { SOURCE_FACTORIES } from "./registry.ts";
import { MOVIE_META, MOVIE_REQ, SERIES_META, SERIES_REQ, spec, testSourceCtx } from "./test-ctx.ts";
import { buildTorznabQueries, mapTorznabItem, TORZNAB_IMDB_WITH_TT } from "./torznab.ts";
import { decodeXml, parseTorznabCaps, parseTorznabItems, torznabError } from "./torznab-xml.ts";

const URL_ = "https://jackett.example/api/v2.0/indexers/all/results/torznab/";
const KEY = "tzkey-0123456789abcdef";
const HASH = "aabbccddeeff00112233445566778899aabbccdd";

const CAPS = `<?xml version="1.0" encoding="UTF-8"?>
<caps><server title="Jackett"/><searching>
  <search available="yes" supportedParams="q"/>
  <tv-search available="yes" supportedParams="q,season,ep,imdbid,tvdbid"/>
  <movie-search available="yes" supportedParams="q,imdbid"/>
</searching></caps>`;

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel>
<item>
  <title><![CDATA[The.Shawshank.Redemption.1994.1080p.BluRay.x264-GRP]]></title>
  <guid>https://jackett.example/dl/1?jackett_apikey=${KEY}</guid>
  <jackettindexer id="tracker1">Tracker One</jackettindexer>
  <size>8589934592</size>
  <link>https://jackett.example/dl/1?jackett_apikey=${KEY}</link>
  <torznab:attr name="seeders" value="120"/>
  <torznab:attr name="infohash" value="${HASH.toUpperCase()}"/>
</item>
<item>
  <title>The Shawshank Redemption 1994 2160p &amp; HDR</title>
  <enclosure url="magnet:?xt=urn:btih:${"1".repeat(40)}&amp;dn=x" length="20000000000" type="application/x-bittorrent"/>
  <torznab:attr name="seeders" value="0"/>
</item>
<item>
  <title>Shawshank.720p</title>
  <link>https://jackett.example/dl/3</link>
</item>
<item><title></title></item>
</channel></rss>`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("torznab XML", () => {
  it("reads items with attributes, CDATA, entities and enclosures", () => {
    const items = parseTorznabItems(RSS);
    expect(items.map((i) => i.title)).toEqual([
      "The.Shawshank.Redemption.1994.1080p.BluRay.x264-GRP",
      "The Shawshank Redemption 1994 2160p & HDR",
      "Shawshank.720p",
    ]);
    expect(items[0]?.attrs.get("seeders")).toBe("120");
    expect(items[0]?.indexer).toBe("Tracker One");
    expect(items[1]?.size).toBe(20_000_000_000);
    expect(items[1]?.enclosureUrl).toBe(`magnet:?xt=urn:btih:${"1".repeat(40)}&dn=x`);
  });

  it("maps items to results: hash from attr or magnet, else the .torrent link", () => {
    const [a, b, c] = parseTorznabItems(RSS).map((i) => mapTorznabItem(i, "Jackett"));
    expect(a).toMatchObject({
      infoHash: HASH,
      seeders: 120,
      sizeBytes: 8589934592,
      origin: "Tracker One",
      downloadUrl: null,
    });
    expect(b).toMatchObject({ infoHash: "1".repeat(40), seeders: 0, origin: "Jackett" });
    expect(c).toMatchObject({
      infoHash: null,
      seeders: null,
      downloadUrl: "https://jackett.example/dl/3",
    });
  });

  it("reads caps and error replies", () => {
    const caps = parseTorznabCaps(CAPS);
    expect(caps?.tvSearch).toEqual({
      available: true,
      params: ["q", "season", "ep", "imdbid", "tvdbid"],
    });
    expect(caps?.movieSearch.params).toEqual(["q", "imdbid"]);
    expect(parseTorznabCaps("<rss/>")).toBeNull();
    expect(
      torznabError('<?xml version="1.0"?><error code="100" description="Invalid API Key"/>'),
    ).toBe("Invalid API Key (code 100)");
    expect(torznabError(RSS)).toBeNull();
    expect(decodeXml("a &lt;b&gt; &#233; &#x41;")).toBe("a <b> é A");
  });
});

describe("torznab queries", () => {
  it("uses id searches the endpoint supports plus text queries", () => {
    const caps = parseTorznabCaps(CAPS);
    expect(TORZNAB_IMDB_WITH_TT).toBe(true);
    expect(buildTorznabQueries(caps, MOVIE_META, MOVIE_REQ)).toEqual([
      { t: "movie", params: { imdbid: "tt0111161" } },
      { t: "search", params: { q: "The Shawshank Redemption 1994" } },
    ]);
    expect(buildTorznabQueries(caps, SERIES_META, SERIES_REQ)).toEqual([
      { t: "tvsearch", params: { imdbid: "tt0903747", season: "1", ep: "2" } },
      { t: "tvsearch", params: { imdbid: "tt0903747", season: "1" } },
      { t: "search", params: { q: "Breaking Bad S01E02" } },
      { t: "search", params: { q: "Breaking Bad S01" } },
    ]);
  });

  it("falls back to tvdbid, and to text only without caps", () => {
    const caps = parseTorznabCaps(CAPS.replace("q,season,ep,imdbid,tvdbid", "q,season,tvdbid"));
    expect(buildTorznabQueries(caps, SERIES_META, SERIES_REQ)[0]).toEqual({
      t: "tvsearch",
      params: { tvdbid: "81189", season: "1" },
    });
    expect(buildTorznabQueries(null, MOVIE_META, MOVIE_REQ)).toEqual([
      { t: "search", params: { q: "The Shawshank Redemption 1994" } },
    ]);
  });
});

describe("torznab source", () => {
  const make = (secret: string | null, ctx = testSourceCtx().ctx) =>
    SOURCE_FACTORIES.torznab(
      spec({ kind: "torznab", name: "Jackett", config: { url: URL_, categories: [2000] }, secret }),
      ctx,
    );

  it("discovers caps once (cached), searches with the key and categories", async () => {
    const calls = mockFetch(
      (req: RecordedRequest) =>
        new Response(req.url.searchParams.get("t") === "caps" ? CAPS : RSS, { status: 200 }),
    );
    const { ctx, kv } = testSourceCtx();
    const results = await make(KEY, ctx).search(MOVIE_META, MOVIE_REQ, AbortSignal.timeout(5000));
    expect(results).toHaveLength(6); // 3 usable items × 2 queries (merged later by hash)
    const searches = calls.filter((c) => c.url.searchParams.get("t") !== "caps");
    // caps come first; the searches then run in parallel, in either order
    expect(calls[0]?.url.searchParams.get("t")).toBe("caps");
    const types = searches.map((c) => c.url.searchParams.get("t"));
    expect(types).toHaveLength(2);
    expect(new Set(types)).toEqual(new Set(["movie", "search"]));
    for (const c of calls) expect(c.url.searchParams.get("apikey")).toBe(KEY);
    const movie = searches.find((c) => c.url.searchParams.get("t") === "movie");
    expect(movie?.url.searchParams.get("cat")).toBe("2000");
    expect([...kv.store.keys()].some((k) => k.startsWith("src:torznab-caps:"))).toBe(true);

    await make(KEY, ctx).search(MOVIE_META, MOVIE_REQ, AbortSignal.timeout(5000));
    expect(calls.filter((c) => c.url.searchParams.get("t") === "caps")).toHaveLength(1);
  });

  it("reports Torznab error replies and rejected keys without the key", async () => {
    mockFetch(() => new Response('<error code="100" description="Invalid API Key"/>'));
    await expect(
      make(KEY).search(MOVIE_META, MOVIE_REQ, AbortSignal.timeout(5000)),
    ).rejects.toThrow("Jackett: Invalid API Key (code 100)");
    mockFetch(() => new Response("nope", { status: 401 }));
    const err = await make(KEY)
      .search(MOVIE_META, MOVIE_REQ, AbortSignal.timeout(5000))
      .catch((e: unknown) => (e instanceof Error ? e.message : "not an Error"));
    expect(err).toContain("Jackett rejected the API key (HTTP 401)");
    expect(err).not.toContain(KEY);
  });
});
