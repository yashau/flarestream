/**
 * kitsu:12 (One Piece) through the real meta route: the dispatcher, its built-meta cache and
 * the anime builder, with Kitsu, TMDB and the id dataset answered by fakes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ANIME_IDS_URL } from "../../anime/ids.ts";
import { harness, seedAddon, TEST_ORIGIN } from "../../routes/test-fakes.ts";
import { META_KV_PREFIX } from "../cache.ts";
import type { MetaDetail } from "../types.ts";
import { onePiece, type Route } from "./fake.ts";
import { META_EPISODES_MS, PARTIAL_META_S } from "./meta.ts";
import { resetAnimeStore } from "./store.ts";

function stubFetch(route: Route) {
  const calls: URL[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    calls.push(url);
    const out = await Promise.resolve(route(url, null));
    if (out instanceof Response) return out;
    if (out === undefined) return new Response("{}", { status: 404 });
    return Response.json(out);
  });
  return calls;
}

async function setup() {
  const h = harness();
  const addon = await seedAddon(h.repo);
  const get = async (id = "kitsu:12") => {
    const res = await h.call(`/u/${addon.token}/meta/series/${id}.json`, {}, TEST_ORIGIN);

    return { res, meta: ((await res.json()) as { meta: MetaDetail }).meta };
  };
  /** the built-meta cache entry's TTL (what dispatch stored) */
  const storedTtl = (id = "kitsu:12") =>
    [...h.env.kv.store.entries()].find(
      ([k]) => k.includes(META_KV_PREFIX) && k.endsWith(`:series:${id}`),
    )?.[1].ttl;
  /** the admin anime meta diagnostic (Access-gated /api) */
  const diagnose = async (id: string, addonId = addon.id) => {
    const res = await h.call(`/api/addons/${addonId}/anime-meta?id=${encodeURIComponent(id)}`);
    return { res, text: await res.text() };
  };
  return { h, get, storedTtl, diagnose };
}

beforeEach(() => resetAnimeStore());
afterEach(() => vi.unstubAllGlobals());

describe("kitsu:12 through the meta route", () => {
  it("counts from TMDB on the first request after a deploy (no id index yet)", async () => {
    const calls = stubFetch(onePiece);
    const { get, storedTtl } = await setup();
    const { res, meta } = await get();
    expect(res.status).toBe(200);
    expect(calls.some((u) => u.toString() === ANIME_IDS_URL)).toBe(true);
    expect(meta.videos).toHaveLength(1156);
    expect(meta.videos?.at(-1)).toMatchObject({ id: "kitsu:12:1156", available: false });
    expect(storedTtl()).toBe(12 * 3600);
  });

  it("counts kitsu:12 like mal:21 while Kitsu's mappings call for the index is slow", async () => {
    // Kitsu's /anime/12/mappings (the index's lookup by Kitsu id) answers late; everything else
    // (Kitsu's entry, which carries the MyAnimeList id, TMDB, the dataset) is prompt
    const calls = stubFetch((u, body) =>
      u.pathname === "/api/edge/anime/12/mappings"
        ? new Promise((r) => setTimeout(() => r(onePiece(u, body)), META_EPISODES_MS + 300))
        : onePiece(u, body),
    );
    const { get, storedTtl } = await setup();
    const mal = await get("mal:21");
    expect(mal.meta.videos).toHaveLength(1156);
    const kitsu = await get("kitsu:12");
    expect(kitsu.res.status).toBe(200);
    expect(kitsu.meta.videos).toHaveLength(1156);
    expect(kitsu.meta.videos?.map((v) => v.id)).toEqual(mal.meta.videos?.map((v) => v.id));
    expect(storedTtl("kitsu:12")).toBe(12 * 3600);
    expect(calls.filter((u) => u.host === "api.themoviedb.org")).toHaveLength(2);
  });

  it("stores a build made without the index for the builder's minutes, not the meta TTL", async () => {
    let datasetUp = false;
    stubFetch((u, body) =>
      u.toString() === ANIME_IDS_URL && !datasetUp
        ? new Response("{}", { status: 503 })
        : onePiece(u, body),
    );
    const { h, get, storedTtl } = await setup();
    const first = await get();
    expect(first.meta.videos).toHaveLength(21);
    expect(storedTtl()).toBe(PARTIAL_META_S);
    expect(first.res.headers.get("Cache-Control")).toContain(`max-age=${PARTIAL_META_S}`);
    // the entry expires after PARTIAL_META_S (the fake KV keeps it: drop it as KV would)
    for (const k of h.env.kv.store.keys()) if (k.includes(META_KV_PREFIX)) h.env.kv.store.delete(k);
    datasetUp = true;
    resetAnimeStore();
    const again = await get();
    expect(again.meta.videos).toHaveLength(1156);
    expect(storedTtl()).toBe(12 * 3600);
  });

  it("counts kitsu:12 by the MyAnimeList id of Kitsu's entry when its own mappings miss", async () => {
    // Kitsu's /anime/12/mappings lists no AniDB / MyAnimeList / AniList id: the lookup by
    // Kitsu id finds no index entry, but Kitsu's entry (include=mappings) carries MAL 21
    stubFetch((u, body) =>
      u.pathname === "/api/edge/anime/12/mappings"
        ? { data: [{ attributes: { externalSite: "thetvdb/series", externalId: "81797" } }] }
        : onePiece(u, body),
    );
    const { get, storedTtl } = await setup();
    const { meta } = await get();
    expect(meta.videos).toHaveLength(1156);
    expect(storedTtl()).toBe(12 * 3600);
  });
});

describe("anime meta diagnostic (admin)", () => {
  it("answers the build's steps: ids, the aired-count decision, the result; no key", async () => {
    stubFetch(onePiece);
    const { get, diagnose } = await setup();
    await get("mal:21");
    const { res, text } = await diagnose("kitsu:12");
    expect(res.status).toBe(200);
    expect(text).not.toContain("tmdb-secret");
    const body = JSON.parse(text) as {
      keys: { tmdb: boolean };
      before: { indexBuilt: unknown; storedMeta: unknown };
      steps: { step: string; detail: unknown }[];
      result: { videos: number; ttlSeconds: number; partial: boolean };
    };
    expect(body.keys.tmdb).toBe(true);
    expect(body.before.indexBuilt).not.toBeNull();
    expect(body.before.storedMeta).toBeNull();
    const aired = body.steps.find((s) => s.step === "aired count");
    expect(aired?.detail).toMatchObject({ asked: "TMDB", tvdbId: 81797 });
    expect(body.steps.some((s) => s.step === "index kitsu:12 (read)")).toBe(true);
    expect(body.result).toMatchObject({ videos: 1156, ttlSeconds: 12 * 3600, partial: false });

    // an id Kitsu doesn't know: the steps, and no result (the public route 404s)
    const unknown = await diagnose("kitsu:7442");
    expect(unknown.res.status).toBe(200);
    expect(JSON.parse(unknown.text)).toMatchObject({ result: null });
    expect((await diagnose("tt0903747")).res.status).toBe(400);
    expect((await diagnose("kitsu:12", "nope")).res.status).toBe(404);
  });
});
