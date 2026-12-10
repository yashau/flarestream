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
import { PARTIAL_META_S } from "./meta.ts";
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
  const get = async () => {
    const res = await h.call(`/u/${addon.token}/meta/series/kitsu:12.json`, {}, TEST_ORIGIN);
    return { res, meta: ((await res.json()) as { meta: MetaDetail }).meta };
  };
  /** the built-meta cache entry's TTL (what dispatch stored) */
  const storedTtl = () =>
    [...h.env.kv.store.entries()].find(([k]) => k.includes(`${META_KV_PREFIX}`))?.[1].ttl;
  return { h, get, storedTtl };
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
});
