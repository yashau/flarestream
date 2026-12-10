import { describe, expect, it } from "vite-plus/test";
import type { AppEnv } from "../lib/env.ts";
import { apiProbes } from "./apis.ts";
import { runProbes, type Probe } from "./probe.ts";
import { torrentProbes } from "./torrents.ts";

const H = "0123456789abcdef0123456789abcdef01234567";
const MAGNET = `magnet:?xt=urn:btih:${H}&amp;dn=Release`;
const KEYS = {
  TMDB_API_KEY: "tmdb-key-0001",
  TVDB_API_KEY: "tvdb-key-0002",
  MDBLIST_API_KEY: "mdblist-key-0003",
  FANART_API_KEY: "fanart-key-0004",
  MAL_CLIENT_ID: "mal-client-0005",
};
const ENV = { ...KEYS } as AppEnv;

/** a normal answer from each provider, by host */
const GOOD: Record<string, unknown> = {
  "api.themoviedb.org": { title: "The Shawshank Redemption" },
  "v3-cinemeta.strem.io": { meta: { name: "The Shawshank Redemption" } },
  "v2.sg.media-imdb.com": { d: [{ id: "tt0111161", l: "The Shawshank Redemption" }] },
  "api.mdblist.com": { ratings: [{ source: "imdb", value: 9.3 }] },
  "webservice.fanart.tv": { movieposter: [{ url: "https://assets.fanart.tv/p.jpg" }] },
  "api.tvmaze.com": [{ id: 1, name: "Pilot" }],
  "api.myanimelist.net": { title: "Cowboy Bebop" },
  "api.jikan.moe": { data: { title: "Cowboy Bebop" } },
  "kitsu.io": { data: { attributes: { canonicalTitle: "Cowboy Bebop" } } },
  "graphql.anilist.co": { data: { Media: { title: { romaji: "Cowboy Bebop" } } } },
  "raw.githubusercontent.com": '{\n  "1": { "tvdb_id": 76885, "mal_id": "1" },',
  "api.github.com": "a".repeat(40),
  "movies-api.accel.li": {
    data: { movies: [{ title: "The Shawshank Redemption", year: 1994, torrents: [{ hash: H }] }] },
  },
  "eztvx.to": { torrents: [{ hash: H, title: "Severance S01E01 1080p WEB H264" }] },
  "api.knaben.org": { hits: [{ title: "The Shawshank Redemption 1994 1080p", hash: H }] },
  "torrents-csv.com": { torrents: [{ infohash: H, name: "The Shawshank Redemption 1994" }] },
  "rutor.info": `<table><tr class="gai"><td><a href="${MAGNET}">m</a><a href="/torrent/1/x">Побег из Шоушенка / The Shawshank Redemption (1994) BDRip</a></td></tr></table>`,
  "comando1.com": [
    {
      id: 1,
      title: { rendered: "Um Sonho de Liberdade" },
      content: { rendered: `<a href="${MAGNET}">1080p</a>` },
    },
  ],
  "feed.animetosho.net": [{ title: "[G] Frieren - 05", info_hash: H, status: "complete" }],
  "nekobt.to": { data: { results: [{ title: "[G] Frieren - 05", infohash: H }] } },
  "www.tokyotosho.info": `<rss><channel><item><title>[G] Frieren - 05</title><description><![CDATA[<a href="${MAGNET}">Magnet</a>]]></description></item></channel></rss>`,
  "seadex.moe": {
    items: [{ alID: 154587, expand: { trs: [{ infoHash: H, releaseGroup: "G" }] } }],
  },
};

/** a normal-looking but empty answer, by host */
const EMPTY: Record<string, unknown> = {
  "api.themoviedb.org": { title: "Another Film" },
  "v3-cinemeta.strem.io": { meta: {} },
  "v2.sg.media-imdb.com": { d: [] },
  "api.mdblist.com": { ratings: [] },
  "webservice.fanart.tv": {},
  "api.tvmaze.com": [],
  "api.myanimelist.net": {},
  "api.jikan.moe": { data: { title: "Trigun" } },
  "kitsu.io": { data: null },
  "graphql.anilist.co": { data: { Media: null } },
  "raw.githubusercontent.com": "<html>not here</html>",
  "api.github.com": "not a sha",
  "movies-api.accel.li": { data: { movie_count: 0 } },
  "eztvx.to": { torrents: [] },
  "api.knaben.org": { hits: [] },
  "torrents-csv.com": { torrents: [] },
  "rutor.info": "<table></table>",
  "comando1.com": [],
  "feed.animetosho.net": [],
  "nekobt.to": { data: { results: [] } },
  "www.tokyotosho.info": "<rss><channel></channel></rss>",
  "seadex.moe": { items: [] },
};

interface Seen {
  url: URL;
  init: RequestInit | undefined;
}

function fixtures(bodies: Record<string, unknown>, seen: Seen[] = []): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    seen.push({ url, init });
    if (url.host === "api4.thetvdb.com") {
      const login = url.pathname.endsWith("/login");
      if (bodies === EMPTY && !login) return Response.json({ data: { name: "Other Show" } });
      return Response.json(
        login ? { data: { token: "tvdb-token" } } : { data: { name: "Breaking Bad" } },
      );
    }
    const body = bodies[url.host];
    if (body === undefined) return new Response("unknown host", { status: 404 });
    return typeof body === "string" ? new Response(body) : Response.json(body);
  };
}

const probes = (): Probe[] => [
  ...apiProbes(ENV, Date.parse("2026-12-10T12:00:00Z")),
  ...torrentProbes(),
];

describe("provider checks against normal answers", () => {
  it("every check passes on its provider's normal answer", async () => {
    const run = await runProbes(probes(), { fetch: fixtures(GOOD) });
    const notOk = run.checks.filter((c) => c.verdict !== "ok");
    expect(notOk.map((c) => `${c.name}: ${c.verdict} ${c.detail}`)).toEqual([]);
  });

  it("every check reports bad data when the answer is empty or wrong", async () => {
    const run = await runProbes(probes(), { fetch: fixtures(EMPTY) });
    const notBad = run.checks.filter((c) => c.verdict !== "bad-data");
    expect(notBad.map((c) => `${c.name}: ${c.verdict} ${c.detail}`)).toEqual([]);
  });

  it("covers the expected providers, with unique names", () => {
    const names = probes().map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual([
      "tmdb",
      "tvdb",
      "cinemeta",
      "imdb-suggest",
      "mdblist",
      "fanart",
      "tvmaze",
      "mal",
      "jikan",
      "kitsu",
      "anilist",
      "anime-ids",
      "github",
      "yts",
      "eztv",
      "knaben",
      "torrents-csv",
      "rutor",
      "comando",
      "animetosho",
      "nekobt",
      "tokyotosho",
      "seadex",
    ]);
  });
});

describe("provider check requests", () => {
  it("send each key the way the real client does, and keys never reach the report", async () => {
    const seen: Seen[] = [];
    const run = await runProbes(probes(), { fetch: fixtures(GOOD, seen) });
    const at = (host: string) => seen.filter((s) => s.url.host === host);
    expect(at("api.themoviedb.org")[0]?.url.searchParams.get("api_key")).toBe(KEYS.TMDB_API_KEY);
    expect(at("api.mdblist.com")[0]?.url.searchParams.get("apikey")).toBe(KEYS.MDBLIST_API_KEY);
    expect(at("webservice.fanart.tv")[0]?.url.searchParams.get("api_key")).toBe(
      KEYS.FANART_API_KEY,
    );
    const malHeaders = new Headers(at("api.myanimelist.net")[0]?.init?.headers);
    expect(malHeaders.get("x-mal-client-id")).toBe(KEYS.MAL_CLIENT_ID);
    const [login, series] = at("api4.thetvdb.com");
    expect(JSON.parse(login?.init?.body as string)).toEqual({ apikey: KEYS.TVDB_API_KEY });
    expect(new Headers(series?.init?.headers).get("authorization")).toBe("Bearer tvdb-token");
    const report = JSON.stringify(run);
    for (const key of Object.values(KEYS)) expect(report).not.toContain(key);
  });

  it("uses a TMDB read-access token as a bearer header, not a query parameter", async () => {
    const token = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln";
    const seen: Seen[] = [];
    const tmdb = apiProbes({ TMDB_API_KEY: token } as AppEnv, 0).filter((p) => p.name === "tmdb");
    await runProbes(tmdb, { fetch: fixtures(GOOD, seen) });
    expect(seen[0]?.url.searchParams.has("api_key")).toBe(false);
    expect(new Headers(seen[0]?.init?.headers).get("authorization")).toBe(`Bearer ${token}`);
  });

  it("skips keyed checks without their key and makes no request for them", async () => {
    const seen: Seen[] = [];
    const keyless = apiProbes({} as AppEnv, 0);
    const run = await runProbes(keyless, { fetch: fixtures(GOOD, seen) });
    const skipped = run.checks.filter((c) => c.verdict === "skipped").map((c) => c.name);
    expect(skipped).toEqual(["tmdb", "tvdb", "mdblist", "fanart", "mal"]);
    const hosts = new Set(seen.map((s) => s.url.host));
    for (const host of ["api.themoviedb.org", "api4.thetvdb.com", "api.mdblist.com"]) {
      expect(hosts.has(host)).toBe(false);
    }
  });

  it("reads only the head of the anime id file", async () => {
    const seen: Seen[] = [];
    const ids = apiProbes(ENV, 0).filter((p) => p.name === "anime-ids");
    await runProbes(ids, { fetch: fixtures(GOOD, seen) });
    expect(new Headers(seen[0]?.init?.headers).get("range")).toBe("bytes=0-2047");
  });
});
