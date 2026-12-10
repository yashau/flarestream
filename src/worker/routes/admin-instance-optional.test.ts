import { describe, expect, it } from "vite-plus/test";
import type { InstanceInfo } from "@shared/api.ts";
import { PAUSE_KEY, resetMdblistPause } from "../browse/ratings/mdblist.ts";
import { harness, T0 } from "./test-fakes.ts";

const MAL_ID = "mal-secret-client-id";
const FANART_KEY = "fanart-secret-key";
const MDBLIST_KEY = "mdblist-secret-key";
const KEYS = { MAL_CLIENT_ID: MAL_ID, FANART_API_KEY: FANART_KEY, MDBLIST_API_KEY: MDBLIST_KEY };

type Answer = (url: URL) => Response | undefined;

/** answers the three optional providers like they normally do; `over` replaces an answer */
function providerFetch(seen: string[], over: Answer = () => undefined): typeof fetch {
  return async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    seen.push(url.host);
    const custom = over(url);
    if (custom) return custom;
    if (url.host === "api.myanimelist.net") return Response.json({ id: 1, title: "Cowboy Bebop" });
    if (url.host === "webservice.fanart.tv") {
      return Response.json({ name: "x", hdmovielogo: [{ url: "a" }], moviebackground: [{}, {}] });
    }
    if (url.host === "api.mdblist.com") {
      return Response.json({ ratings: [{ source: "imdb", value: 9.3 }, { value: null }] });
    }
    return new Response("not found", { status: 404 });
  };
}

async function testAll(h: ReturnType<typeof harness>) {
  const res = await h.call("/api/instance/test", { method: "POST" });
  const text = await res.text();
  for (const key of Object.values(KEYS)) expect(text).not.toContain(key);
  return (JSON.parse(text) as InstanceInfo).integrations;
}

describe("POST /api/instance/test: optional integrations", () => {
  it("really checks MAL, fanart.tv and MDBList with their keys", async () => {
    resetMdblistPause();
    const seen: string[] = [];
    const h = harness({ env: KEYS, diagnosticsFetch: providerFetch(seen) });
    const got = await testAll(h);
    expect(got.mal).toEqual({ configured: true, ok: true, detail: "found Cowboy Bebop" });
    expect(got.fanart).toEqual({
      configured: true,
      ok: true,
      detail: "3 images for The Shawshank Redemption",
    });
    expect(got.mdblist).toEqual({
      configured: true,
      ok: true,
      detail: "1 ratings for The Shawshank Redemption",
    });
    // one call each: MDBList's daily quota is small
    expect(seen.filter((h) => h === "api.mdblist.com")).toHaveLength(1);
    expect(seen.filter((h) => h === "api.myanimelist.net")).toHaveLength(1);
    expect(seen.filter((h) => h === "webservice.fanart.tv")).toHaveLength(1);
  });

  it("reports a rejected key or a wrong answer as a failure, without the key", async () => {
    resetMdblistPause();
    const h = harness({
      env: KEYS,
      diagnosticsFetch: providerFetch([], (url) => {
        if (url.host === "api.myanimelist.net") return new Response(MAL_ID, { status: 401 });
        if (url.host === "webservice.fanart.tv") return Response.json({ name: "x" });
        if (url.host === "api.mdblist.com") return Response.json({ id: 1, title: "Cowboy Bebop" });
        return undefined;
      }),
    });
    const got = await testAll(h);
    expect(got.mal).toEqual({ configured: true, ok: false, detail: "key rejected (HTTP 401)" });
    expect(got.fanart).toEqual({ configured: true, ok: false, detail: "no images" });
    expect(got.mdblist).toEqual({ configured: true, ok: false, detail: "no ratings" });
  });

  it("does not call MDBList while its quota pause is on", async () => {
    resetMdblistPause();
    const seen: string[] = [];
    const h = harness({ env: KEYS, diagnosticsFetch: providerFetch(seen) });
    const until = T0 + 2 * 3600_000;
    await h.env.kv.put(PAUSE_KEY, JSON.stringify({ until }));
    const got = await testAll(h);
    expect(seen).not.toContain("api.mdblist.com");
    expect(got.mdblist).toEqual({
      configured: true,
      ok: null,
      detail: "paused until 2026-12-10 14:00 UTC (daily quota): not called",
    });
    expect(got.mal?.ok).toBe(true);
  });

  it("leaves unconfigured ones untested and makes no calls for them", async () => {
    const seen: string[] = [];
    const h = harness({ diagnosticsFetch: providerFetch(seen) });
    const got = await testAll(h);
    expect(seen).toEqual([]);
    expect(got.mal).toEqual({
      configured: false,
      ok: null,
      detail: "not configured (keyless fallback)",
    });
    expect(got.fanart).toEqual({
      configured: false,
      ok: null,
      detail: "not configured (TMDB artwork)",
    });
    expect(got.mdblist).toEqual({
      configured: false,
      ok: null,
      detail: "not configured (no list slots or ratings line)",
    });
  });
});
