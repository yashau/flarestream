/**
 * Checks for the public torrent sources at their default addresses: one search each, shaped
 * like the source's own first request, read by the source's own parser, and passing when it
 * finds at least one result. Films search The Shawshank Redemption, TV Severance, anime
 * Sousou no Frieren (the same samples as a source's Test button).
 */
import {
  ANIMETOSHO_DEFAULT_URL,
  COMANDO_DEFAULT_URL,
  EZTV_DEFAULT_URL,
  KNABEN_DEFAULT_URL,
  NEKOBT_DEFAULT_URL,
  RUTOR_DEFAULT_URL,
  SEADEX_DEFAULT_URL,
  TOKYOTOSHO_DEFAULT_CATEGORIES,
  TOKYOTOSHO_DEFAULT_URL,
  TORRENTS_CSV_DEFAULT_URL,
  YTS_DEFAULT_URL,
} from "@shared/sources.ts";
import { mapAnimeToshoRows, type AnimeToshoRow } from "../sources/animetosho.ts";
import { checkComandoAnswer, parseComandoPosts } from "../sources/comando.ts";
import { PUBLIC_SOURCE_USER_AGENT } from "../sources/cooldown.ts";
import { mapEztvTorrent, type EztvTorrent } from "../sources/eztv.ts";
import {
  KNABEN_MOVIE_CATEGORIES,
  knabenBody,
  mapKnabenHits,
  type KnabenHit,
} from "../sources/knaben.ts";
import { mapNekoTorrents, type NekoTorrent } from "../sources/nekobt.ts";
import { parseRutorPage } from "../sources/rutor.ts";
import { parseSeadexEntries } from "../sources/seadex.ts";
import { parseTokyoToshoRss } from "../sources/tokyotosho.ts";
import { mapTorrentsCsvRows, type TorrentsCsvRow } from "../sources/torrents-csv.ts";
import { mapYtsMovies, type YtsMovie } from "../sources/yts.ts";
import { BadData, expectMany, type Probe } from "./probe.ts";

const FILM = { imdb: "tt0111161", title: "The Shawshank Redemption", ru: "Побег из Шоушенка" };
const FILM_PT = "Um Sonho de Liberdade";
const SHOW = { imdbDigits: "11280740" };
/** AniList 154587 / AniDB 17617 */
const ANIME = { anilist: 154587, anidb: 17617, title: "Sousou no Frieren" };
const UA = { "user-agent": PUBLIC_SOURCE_USER_AGENT };

const hostOf = (url: string) => new URL(url).host;

function torrentProbe(p: Omit<Probe, "group" | "key" | "hosts"> & { base: string }): Probe {
  return { ...p, group: "torrents", key: null, hosts: [hostOf(p.base)] };
}

function jsonArray<T>(value: unknown, what: string): T[] {
  if (!Array.isArray(value)) throw new BadData(`no ${what} list in the answer`);
  return value as T[];
}

export function torrentProbes(): Probe[] {
  return [
    torrentProbe({
      name: "yts",
      label: "YTS",
      usedFor: "film torrents by IMDb id",
      base: YTS_DEFAULT_URL,
      async run(ctx) {
        const url = new URL(`${YTS_DEFAULT_URL}/api/v2/list_movies.json`);
        url.searchParams.set("query_term", FILM.imdb);
        url.searchParams.set("limit", "5");
        const body = await ctx.json<{ data?: { movies?: YtsMovie[] | null } | null }>(
          url.toString(),
        );
        if (!body?.data) throw new BadData("no data in the answer");
        return expectMany(mapYtsMovies(body.data.movies ?? [], FILM.imdb), "results");
      },
    }),
    torrentProbe({
      name: "eztv",
      label: "EZTV",
      usedFor: "TV torrents by IMDb id",
      base: EZTV_DEFAULT_URL,
      async run(ctx) {
        const url = new URL(`${EZTV_DEFAULT_URL}/api/get-torrents`);
        url.searchParams.set("imdb_id", SHOW.imdbDigits);
        url.searchParams.set("limit", "10");
        url.searchParams.set("page", "1");
        const body = await ctx.json<{ torrents?: EztvTorrent[] | null }>(url.toString());
        const rows = jsonArray<EztvTorrent>(body?.torrents, "torrent");
        return expectMany(rows.map(mapEztvTorrent).filter(Boolean), "results");
      },
    }),
    torrentProbe({
      name: "knaben",
      label: "Knaben",
      usedFor: "public tracker index search by title",
      base: KNABEN_DEFAULT_URL,
      async run(ctx) {
        const body = await ctx.json<{ hits?: KnabenHit[] }>(KNABEN_DEFAULT_URL, {
          method: "POST",
          headers: { "content-type": "application/json", ...UA },
          body: JSON.stringify(knabenBody(`${FILM.title} 1994`, KNABEN_MOVIE_CATEGORIES)),
        });
        return expectMany(mapKnabenHits(jsonArray<KnabenHit>(body?.hits, "hit")), "results");
      },
    }),
    torrentProbe({
      name: "torrents-csv",
      label: "Torrents-CSV",
      usedFor: "open torrent database search by title",
      base: TORRENTS_CSV_DEFAULT_URL,
      async run(ctx) {
        const url = new URL(`${TORRENTS_CSV_DEFAULT_URL}/service/search`);
        url.searchParams.set("q", `${FILM.title} 1994`);
        url.searchParams.set("size", "25");
        const body = await ctx.json<{ torrents?: TorrentsCsvRow[] }>(url.toString(), {
          headers: UA,
        });
        const rows = jsonArray<TorrentsCsvRow>(body?.torrents, "torrent");
        return expectMany(mapTorrentsCsvRows(rows), "results");
      },
    }),
    torrentProbe({
      name: "rutor",
      label: "Rutor",
      usedFor: "Russian-audio films and TV by title",
      base: RUTOR_DEFAULT_URL,
      async run(ctx) {
        const html = await ctx.text(
          `${RUTOR_DEFAULT_URL}/search/0/0/100/2/${encodeURIComponent(`${FILM.ru} 1994`)}`,
          { headers: { ...UA, accept: "text/html" } },
        );
        return expectMany(parseRutorPage(html), "results");
      },
    }),
    torrentProbe({
      name: "comando",
      label: "Comando",
      usedFor: "Brazilian Portuguese films and TV by title",
      base: COMANDO_DEFAULT_URL,
      async run(ctx) {
        const url = new URL(`${COMANDO_DEFAULT_URL}/wp-json/wp/v2/posts`);
        url.searchParams.set("search", FILM_PT);
        url.searchParams.set("orderby", "relevance");
        url.searchParams.set("per_page", "10");
        url.searchParams.set("_fields", "id,title,content");
        const body = await ctx.json<unknown>(url.toString(), { headers: UA });
        let posts;
        try {
          posts = checkComandoAnswer(body, "Comando", hostOf(COMANDO_DEFAULT_URL));
        } catch {
          throw new BadData("not WordPress posts");
        }
        return expectMany(parseComandoPosts(posts), "magnets");
      },
    }),
    torrentProbe({
      name: "animetosho",
      label: "AnimeTosho",
      usedFor: "anime torrents by AniDB id or title",
      base: ANIMETOSHO_DEFAULT_URL,
      async run(ctx) {
        const body = await ctx.json<unknown>(`${ANIMETOSHO_DEFAULT_URL}/json?aid=${ANIME.anidb}`, {
          headers: UA,
        });
        return expectMany(mapAnimeToshoRows(jsonArray<AnimeToshoRow>(body, "row")), "results");
      },
    }),
    torrentProbe({
      name: "nekobt",
      label: "nekoBT",
      usedFor: "anime torrents by title",
      base: NEKOBT_DEFAULT_URL,
      async run(ctx) {
        const url = new URL(`${NEKOBT_DEFAULT_URL}/api/v1/torrents/search`);
        url.searchParams.set("query", ANIME.title);
        url.searchParams.set("limit", "100");
        url.searchParams.set("offset", "0");
        const body = await ctx.json<{ error?: unknown; data?: { results?: NekoTorrent[] } }>(
          url.toString(),
          { headers: UA },
        );
        if (!body || body.error) throw new BadData("answered with an error");
        const rows = jsonArray<NekoTorrent>(body.data?.results, "result");
        return expectMany(mapNekoTorrents(rows), "results");
      },
    }),
    torrentProbe({
      name: "tokyotosho",
      label: "TokyoTosho",
      usedFor: "anime torrents by title (RSS)",
      base: TOKYOTOSHO_DEFAULT_URL,
      async run(ctx) {
        const url = new URL(`${TOKYOTOSHO_DEFAULT_URL}/rss.php`);
        url.searchParams.set("terms", ANIME.title);
        url.searchParams.set("filter", TOKYOTOSHO_DEFAULT_CATEGORIES.join(","));
        const xml = await ctx.text(url.toString(), {
          headers: { accept: "application/rss+xml, application/xml;q=0.9", ...UA },
        });
        if (!/<rss[\s>]/i.test(xml)) throw new BadData("not an RSS feed");
        return expectMany(parseTokyoToshoRss(xml), "results");
      },
    }),
    torrentProbe({
      name: "seadex",
      label: "SeaDex",
      usedFor: "best anime releases by AniList id",
      base: SEADEX_DEFAULT_URL,
      async run(ctx) {
        const url = new URL(`${SEADEX_DEFAULT_URL}/api/collections/entries/records`);
        url.searchParams.set("filter", `(alID=${ANIME.anilist})`);
        url.searchParams.set("expand", "trs");
        const body = await ctx.json<unknown>(url.toString());
        return expectMany(parseSeadexEntries(body, ANIME.anilist), "releases");
      },
    }),
  ];
}
