import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { MediaMeta, MediaRequest } from "../core/types.ts";
import { createSource } from "./registry.ts";
import { signal, spec, testContext } from "./source-testing.ts";
import { buildTokyoToshoQueries, parseTokyoToshoRss } from "./tokyotosho.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** two items as the feed sends them (trimmed from a live answer) */
const ITEM_BATCH = `<item>
<category>Batch</category>
<title>[SubsPlease] Sousou no Frieren (01-28) (1080p) [Batch]</title>
<link><![CDATA[https://nyaa.example/view/2113824/torrent]]></link>
<description><![CDATA[<a href="https://nyaa.example/view/2113824/torrent">Torrent Link</a><br />
<a href="magnet:?xt=urn:btih:B4QHRSUW725JRMOYS77W53E75EH2GIZH&tr=http://tracker.example:7777/announce&tr=udp://tracker.example:1337/announce">Magnet Link</a><br />
<a href="https://www.tokyotosho.info/details.php?id=2083171">Tokyo Tosho</a><br />
Size: 39.3GB<br />
Authorized: Yes<br />
Submitter: subsplease<br />
Comment: Released by SubsPlease.]]></description>
<guid><![CDATA[https://www.tokyotosho.info/details.php?id=2083171]]>
</guid>
<pubDate>Sun, 24 May 2026 19:50:51 GMT</pubDate>
</item>`;
const ITEM_ANIME = `<item>
<category>Anime</category>
<title>[Beatrice-Raws] Sousou no Frieren &amp; Friends [BDRip 1920x1080 HEVC TrueHD]</title>
<link><![CDATA[https://raws.example/dl/1642]]></link>
<description><![CDATA[<a href="https://raws.example/dl/1642">Torrent Link</a><br />
<a href="magnet:?xt=urn:btih:0123456789ABCDEF0123456789ABCDEF01234567&amp;tr=https://bt.example/announce">Magnet Link</a><br />
Size:&nbsp;512.5MiB<br />
Authorized: Yes<br />]]></description>
<pubDate>Wed, 31 Jul 2024 18:47:40 GMT</pubDate>
</item>`;
const ITEM_LINK_ONLY = `<item><title>link only</title><link>https://raws.example/dl/9</link>
<description><![CDATA[Size: 1GB]]></description></item>`;
const ITEM_NOTHING = `<item><title>nothing</title><description>Size: 1GB</description></item>`;
const rss = (...items: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>\n<title>Tokyo Toshokan</title><ttl>15</ttl>${items.join("\n")}</channel></rss>`;

const meta: MediaMeta = {
  type: "series",
  imdbId: "tt22248376",
  tmdbId: 209867,
  title: "Sousou no Frieren",
  aliases: ["Frieren: Beyond Journey's End"],
  year: 2023,
  absoluteEpisode: 33,
};
const req: MediaRequest = {
  type: "series",
  rawId: "tt22248376:2:5",
  imdbId: "tt22248376",
  tmdbId: null,
  season: 2,
  episode: 5,
};

describe("tokyotosho RSS", () => {
  it("reads base32 and hex magnets, display sizes and entities; no seeders", () => {
    const out = parseTokyoToshoRss(rss(ITEM_BATCH, ITEM_ANIME, ITEM_LINK_ONLY, ITEM_NOTHING));
    expect(out).toEqual([
      {
        infoHash: "0f2078ca96feba98b1d897ff6eec9fe90fa32327",
        title: "[SubsPlease] Sousou no Frieren (01-28) (1080p) [Batch]",
        sizeBytes: 39_300_000_000,
        // "39.3GB": rounded to 0.1 and GB may mean GiB
        sizeTolerance: Math.ceil(39.35 * 1024 ** 3 - 39_300_000_000),
        seeders: null,
        origin: "TokyoTosho",
        magnet: null,
        downloadUrl: "https://nyaa.example/view/2113824/torrent",
      },
      expect.objectContaining({
        infoHash: "0123456789abcdef0123456789abcdef01234567",
        title: "[Beatrice-Raws] Sousou no Frieren & Friends [BDRip 1920x1080 HEVC TrueHD]",
        sizeBytes: Math.round(512.5 * 1024 ** 2),
      }),
      // no magnet: the link still lets the pipeline resolve the hash
      expect.objectContaining({ infoHash: null, downloadUrl: "https://raws.example/dl/9" }),
    ]);
    expect(parseTokyoToshoRss(rss())).toEqual([]);
  });

  it("queries the absolute episode and SxxEyy, Latin titles only", () => {
    expect(buildTokyoToshoQueries(meta, req)).toEqual([
      "Sousou no Frieren 33",
      "Sousou no Frieren S02E05",
      "Frieren Beyond Journey s End 33",
    ]);
    const film = { ...req, type: "movie" as const, season: null, episode: null };
    expect(buildTokyoToshoQueries({ ...meta, aliases: ["フリーレン"] }, film)).toEqual([
      "Sousou no Frieren",
    ]);
  });
});

describe("tokyotosho source", () => {
  it("searches the anime and batch categories, dedupes and caches", async () => {
    const { ctx, calls } = testContext(
      () => new Response(rss(ITEM_BATCH), { headers: { "content-type": "application/rss+xml" } }),
    );
    const src = createSource(spec("tokyotosho"), ctx);
    const out = await src.search(meta, req, signal());
    expect(out).toHaveLength(1);
    // the queries run in parallel, so the requests may go out in any order
    const urls = calls.map((c) => c.url.href);
    expect(urls).toHaveLength(3);
    expect(new Set(urls)).toEqual(
      new Set([
        "https://www.tokyotosho.info/rss.php?terms=Sousou+no+Frieren+33&filter=1%2C11",
        "https://www.tokyotosho.info/rss.php?terms=Sousou+no+Frieren+S02E05&filter=1%2C11",
        "https://www.tokyotosho.info/rss.php?terms=Frieren+Beyond+Journey+s+End+33&filter=1%2C11",
      ]),
    );
    for (const c of calls) expect(c.headers.get("user-agent")).toMatch(/^FlareStream\//);
    await src.search(meta, req, signal());
    expect(calls).toHaveLength(3);
  });

  it("uses configured categories", async () => {
    const { ctx, calls } = testContext(() => new Response(rss()));
    await createSource(spec("tokyotosho", { categories: [7] }), ctx).search(
      { ...meta, aliases: [] },
      { ...req, type: "movie", season: null, episode: null },
      signal(),
    );
    expect(calls.map((c) => c.url.searchParams.get("filter"))).toEqual(["7"]);
  });

  it("errors on a non-RSS answer and pauses on HTTP 429", async () => {
    const odd = testContext(() => new Response("<html>challenge</html>"));
    await expect(
      createSource(spec("tokyotosho"), odd.ctx).search(meta, req, signal()),
    ).rejects.toThrow("odd answer from www.tokyotosho.info");
    const limited = testContext(() => new Response("", { status: 429 }));
    const src = createSource(spec("tokyotosho"), limited.ctx);
    await expect(src.search(meta, req, signal())).rejects.toThrow(
      /www\.tokyotosho\.info refused the request \(HTTP 429\); paused for 60 s/,
    );
    const before = limited.calls.length;
    await expect(src.search(meta, req, signal())).rejects.toThrow(/paused/);
    expect(limited.calls.length).toBe(before);
  });
});
