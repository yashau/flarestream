/**
 * Checks for the metadata and catalog APIs: one known title each (The Shawshank Redemption,
 * Breaking Bad, Cowboy Bebop), checked by name in the answer. Keys come from the Worker
 * secrets and only ever go where the real client sends them.
 */
import { DMM_REPO } from "../sources/dmm/ingest.ts";
import {
  fanartKey,
  malClientId,
  mdblistKey,
  tmdbKey,
  tvdbKey,
  tvdbPin,
  type AppEnv,
} from "../lib/env.ts";
import { detectTmdbAuthMode } from "../meta/tmdb.ts";
import { BadData, expectMany, expectTitle, type Probe } from "./probe.ts";

const SHAWSHANK = { imdb: "tt0111161", tmdb: 278, title: "The Shawshank Redemption" };
const BREAKING_BAD = { tvdb: 81189, title: "Breaking Bad" };
const COWBOY_BEBOP = { mal: 1, kitsu: 1, anilist: 1, title: "Cowboy Bebop" };

export function apiProbes(env: AppEnv, nowMs: number): Probe[] {
  const tmdb = tmdbKey(env);
  const tvdb = tvdbKey(env);
  const pin = tvdbPin(env);
  const mdblist = mdblistKey(env);
  const fanart = fanartKey(env);
  const mal = malClientId(env);
  const github = env.GITHUB_TOKEN?.trim() || undefined;
  const today = new Date(nowMs).toISOString().slice(0, 10);

  return [
    {
      name: "tmdb",
      label: "TMDB",
      group: "metadata",
      usedFor: "titles, posters, episodes, translations and most catalogs",
      hosts: ["api.themoviedb.org"],
      key: Boolean(tmdb),
      async run(ctx) {
        const key = tmdb ?? "";
        const bearer = detectTmdbAuthMode(key) === "v4-bearer";
        const url = new URL(`https://api.themoviedb.org/3/movie/${SHAWSHANK.tmdb}`);
        if (!bearer) url.searchParams.set("api_key", key);
        const body = await ctx.json<{ title?: unknown }>(url.toString(), {
          headers: bearer ? { authorization: `Bearer ${key}` } : {},
        });
        return expectTitle(body?.title, SHAWSHANK.title);
      },
    },
    {
      name: "tvdb",
      label: "TheTVDB",
      group: "metadata",
      usedFor: "series episode lists and absolute numbering",
      hosts: ["api4.thetvdb.com"],
      key: Boolean(tvdb),
      async run(ctx) {
        const login = await ctx.json<{ data?: { token?: unknown } }>(
          "https://api4.thetvdb.com/v4/login",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(pin ? { apikey: tvdb, pin } : { apikey: tvdb }),
          },
        );
        const token = login?.data?.token;
        if (typeof token !== "string" || !token) throw new BadData("login gave no token");
        const body = await ctx.json<{ data?: { name?: unknown } }>(
          `https://api4.thetvdb.com/v4/series/${BREAKING_BAD.tvdb}`,
          { headers: { authorization: `Bearer ${token}` } },
        );
        return `login ok, ${expectTitle(body?.data?.name, BREAKING_BAD.title)}`;
      },
    },
    {
      name: "cinemeta",
      label: "Cinemeta",
      group: "metadata",
      usedFor: "IMDb-based metadata fallback and the Popular catalogs",
      hosts: ["v3-cinemeta.strem.io"],
      key: null,
      async run(ctx) {
        const body = await ctx.json<{ meta?: { name?: unknown } }>(
          `https://v3-cinemeta.strem.io/meta/movie/${SHAWSHANK.imdb}.json`,
        );
        return expectTitle(body?.meta?.name, SHAWSHANK.title);
      },
    },
    {
      name: "imdb-suggest",
      label: "IMDb suggestions",
      group: "metadata",
      usedFor: "title and year by IMDb id when Cinemeta has none",
      hosts: ["v2.sg.media-imdb.com"],
      key: null,
      async run(ctx) {
        const body = await ctx.json<{ d?: { id?: unknown; l?: unknown }[] }>(
          `https://v2.sg.media-imdb.com/suggestion/t/${SHAWSHANK.imdb}.json`,
        );
        const hit = (body?.d ?? []).find((d) => d?.id === SHAWSHANK.imdb);
        return expectTitle(hit?.l, SHAWSHANK.title);
      },
    },
    {
      name: "mdblist",
      label: "MDBList",
      group: "catalogs",
      usedFor: "list catalogs and the ratings line",
      hosts: ["api.mdblist.com"],
      key: Boolean(mdblist),
      async run(ctx) {
        const url = `https://api.mdblist.com/imdb/movie/${SHAWSHANK.imdb}?apikey=${encodeURIComponent(mdblist ?? "")}`;
        const body = await ctx.json<{ ratings?: { value?: unknown }[] }>(url);
        const rated = (body?.ratings ?? []).filter(
          (r) => r?.value !== null && r?.value !== undefined,
        );
        return expectMany(rated, "ratings");
      },
    },
    {
      name: "fanart",
      label: "fanart.tv",
      group: "catalogs",
      usedFor: "logos and backgrounds",
      hosts: ["webservice.fanart.tv"],
      key: Boolean(fanart),
      async run(ctx) {
        const url = `https://webservice.fanart.tv/v3/movies/${SHAWSHANK.tmdb}?api_key=${encodeURIComponent(fanart ?? "")}`;
        const body = await ctx.json<Record<string, unknown>>(url);
        const images = Object.values(body ?? {})
          .filter(Array.isArray)
          .flat();
        return expectMany(images, "images");
      },
    },
    {
      name: "tvmaze",
      label: "TVmaze",
      group: "catalogs",
      usedFor: "the airing-today and streaming schedule catalogs",
      hosts: ["api.tvmaze.com"],
      key: null,
      async run(ctx) {
        const body = await ctx.json<unknown[]>(
          `https://api.tvmaze.com/schedule?country=US&date=${today}`,
        );
        return expectMany(body, "episodes scheduled today");
      },
    },
    {
      name: "mal",
      label: "MyAnimeList API",
      group: "catalogs",
      usedFor: "anime catalogs (official API, with MAL_CLIENT_ID)",
      hosts: ["api.myanimelist.net"],
      key: Boolean(mal),
      async run(ctx) {
        const body = await ctx.json<{ title?: unknown }>(
          `https://api.myanimelist.net/v2/anime/${COWBOY_BEBOP.mal}?fields=title`,
          { headers: { "X-MAL-CLIENT-ID": mal ?? "" } },
        );
        return expectTitle(body?.title, COWBOY_BEBOP.title);
      },
    },
    {
      name: "jikan",
      label: "Jikan",
      group: "catalogs",
      usedFor: "anime catalogs without a MAL client id",
      hosts: ["api.jikan.moe"],
      key: null,
      async run(ctx) {
        const body = await ctx.json<{ data?: { title?: unknown } }>(
          `https://api.jikan.moe/v4/anime/${COWBOY_BEBOP.mal}`,
        );
        return expectTitle(body?.data?.title, COWBOY_BEBOP.title);
      },
    },
    {
      name: "kitsu",
      label: "Kitsu",
      group: "catalogs",
      usedFor: "anime catalogs, episodes and anime id mapping",
      hosts: ["kitsu.io"],
      key: null,
      async run(ctx) {
        const body = await ctx.json<{ data?: { attributes?: { canonicalTitle?: unknown } } }>(
          `https://kitsu.io/api/edge/anime/${COWBOY_BEBOP.kitsu}`,
          { headers: { accept: "application/vnd.api+json" } },
        );
        return expectTitle(body?.data?.attributes?.canonicalTitle, COWBOY_BEBOP.title);
      },
    },
    {
      name: "anilist",
      label: "AniList",
      group: "catalogs",
      usedFor: "anime catalogs and anime metadata",
      hosts: ["graphql.anilist.co"],
      key: null,
      async run(ctx) {
        const body = await ctx.json<{ data?: { Media?: { title?: { romaji?: unknown } } } }>(
          "https://graphql.anilist.co",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              query: `query{Media(id:${COWBOY_BEBOP.anilist},type:ANIME){title{romaji}}}`,
            }),
          },
        );
        return expectTitle(body?.data?.Media?.title?.romaji, COWBOY_BEBOP.title);
      },
    },
    {
      name: "anime-ids",
      label: "Anime id dataset (GitHub)",
      group: "metadata",
      usedFor: "AniDB / MAL / AniList to TVDB / IMDb / TMDB id mapping",
      hosts: ["raw.githubusercontent.com"],
      key: null,
      async run(ctx) {
        // the file is ~2 MB: the first 2 KB show it is there and still in the expected shape
        const head = await ctx.text(
          "https://raw.githubusercontent.com/Kometa-Team/Anime-IDs/master/anime_ids.json",
          { headers: { range: "bytes=0-2047" } },
        );
        if (!head.trimStart().startsWith("{") || !/"tvdb_id"|"mal_id"/.test(head)) {
          throw new BadData("not the anime id file");
        }
        return "file present";
      },
    },
    {
      name: "github",
      label: "GitHub API",
      group: "torrents",
      usedFor: "DMM hash list imports (latest commit)",
      hosts: ["api.github.com"],
      // GITHUB_TOKEN is optional: without it the check runs unauthenticated
      key: null,
      async run(ctx) {
        const sha = await ctx.text(`https://api.github.com/repos/${DMM_REPO}/commits/main`, {
          headers: {
            accept: "application/vnd.github.sha",
            "user-agent": "flarestream-hashlist-import",
            "x-github-api-version": "2022-11-28",
            ...(github ? { authorization: `Bearer ${github}` } : {}),
          },
        });
        if (!/^[0-9a-f]{40}$/.test(sha.trim())) throw new BadData("no commit sha");
        return github ? "latest commit found (with token)" : "latest commit found (no token)";
      },
    },
  ];
}
