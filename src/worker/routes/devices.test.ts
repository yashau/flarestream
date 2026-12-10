import type { AddonDevices } from "@shared/api.ts";
import { describe, expect, it } from "vite-plus/test";
import { DEVICE_WRITE_INTERVAL_S, deviceInfo, USER_AGENT_MAX } from "./devices.ts";
import { PLAY_COALESCE_S } from "./play.ts";
import { HASH_A, harness, seedAddon, T0, TEST_ORIGIN } from "./test-fakes.ts";

const O = TEST_ORIGIN;
const IP = "203.0.113.7";
const V6 = "2001:db8::42";
const from = (ip: string, ua = "Stremio/4.4") => ({
  headers: { "CF-Connecting-IP": ip, "User-Agent": ua },
});
const WINDOW_MS = DEVICE_WRITE_INTERVAL_S * 1000;

async function setup(opts: { edgeCache?: boolean } = {}) {
  const h = harness(opts);
  const addon = await seedAddon(h.repo);
  const devices = () => h.repo.listDevices(addon.id);
  return { h, addon, devices, manifest: `/u/${addon.token}/manifest.json` };
}

describe("device tracking on /u/<token>/...", () => {
  it("records the device of a valid token's request", async () => {
    const { h, devices, manifest } = await setup();
    expect((await h.call(manifest, from(IP), O)).status).toBe(200);
    expect(await devices()).toEqual([
      {
        ip: IP,
        firstSeen: new Date(T0).toISOString(),
        lastSeen: new Date(T0).toISOString(),
        requests: 1,
        plays: 0,
        userAgent: "Stremio/4.4",
        country: null,
        city: null,
        asn: null,
        asOrg: null,
      },
    ]);
  });

  it("never records for unknown, malformed or switched-off tokens, nor without a client IP", async () => {
    const { h, addon, manifest } = await setup();
    await h.call("/u/tok_unknownunknownunknownunknown/manifest.json", from(IP), O);
    await h.call("/u/bad!/manifest.json", from(IP), O);
    await h.call(manifest, {}, O);
    expect(h.repo.deviceStore.devices.size).toBe(0);
    await h.repo.updateAddon({ ...addon, enabled: false });
    await h.call(manifest, from(IP), O);
    await h.call(`/u/${addon.token}/stream/movie/tt0133093.json`, from(IP), O);
    expect(h.repo.deviceStore.devices.size).toBe(0);
  });

  it("the install page is a browser visit, not a device", async () => {
    const { h, addon, devices } = await setup();
    expect((await h.call(`/u/${addon.token}`, from(IP), O)).status).toBe(200);
    expect((await h.call(`/u/${addon.token}/`, from(IP), O)).status).toBe(200);
    expect(await devices()).toEqual([]);
  });

  it("coalesces writes per device within the window, then writes the count held", async () => {
    const { h, devices, manifest } = await setup();
    for (let i = 0; i < 4; i++) await h.call(manifest, from(IP), O);
    // one write so far: the first request
    expect((await devices())[0]?.requests).toBe(1);
    h.setNow(T0 + WINDOW_MS);
    await h.call(manifest, from(IP, "Nuvio/1.2"), O);
    expect(await devices()).toEqual([
      expect.objectContaining({
        requests: 5,
        lastSeen: new Date(T0 + WINDOW_MS).toISOString(),
        firstSeen: new Date(T0).toISOString(),
        userAgent: "Nuvio/1.2",
      }),
    ]);
  });

  it("each device has its own window; IPv6 kept as-is", async () => {
    const { h, devices, manifest } = await setup();
    await h.call(manifest, from(IP), O);
    await h.call(manifest, from(V6), O);
    await h.call(manifest, from(V6), O);
    // same last-seen time: ordered by IP
    expect((await devices()).map((d) => [d.ip, d.requests])).toEqual([
      [V6, 1],
      [IP, 1],
    ]);
  });

  it("another isolate of the datacenter holds its count while the edge marker is live", async () => {
    const { h, devices, manifest } = await setup();
    await h.call(manifest, from(IP), O);
    h.newIsolate();
    h.setNow(T0 + 1000);
    await h.call(manifest, from(IP), O);
    await h.call(manifest, from(IP), O);
    expect((await devices())[0]?.requests).toBe(1);
    // after the window the second isolate writes what it held, plus this request
    h.setNow(T0 + 1000 + WINDOW_MS);
    await h.call(manifest, from(IP), O);
    expect((await devices())[0]?.requests).toBe(4);
  });

  it("without the Cache API it still coalesces per isolate", async () => {
    const { h, devices, manifest } = await setup({ edgeCache: false });
    await h.call(manifest, from(IP), O);
    await h.call(manifest, from(IP), O);
    expect((await devices())[0]?.requests).toBe(1);
  });

  it("counts one play per resolved play, not per coalesced player request", async () => {
    const { h, addon, devices } = await setup();
    const play = `/u/${addon.token}/play/${HASH_A}/Movie.2160p?m=tt0133093`;
    await h.call(play, from(IP), O);
    await h.call(play, { ...from(IP), method: "HEAD" }, O);
    expect((await devices())[0]?.plays).toBe(1);
    h.setNow(T0 + (PLAY_COALESCE_S + 1) * 1000);
    await h.call(play, from(IP), O);
    expect((await devices())[0]?.plays).toBe(2);
    // a failed resolve is no play
    h.integ.resolve.mockResolvedValueOnce({ status: "error", message: "dead", code: "failed" });
    h.setNow(T0 + 2 * (PLAY_COALESCE_S + 1) * 1000);
    await h.call(play, from(IP), O);
    expect((await devices())[0]?.plays).toBe(2);
  });
});

describe("deviceInfo", () => {
  it("reads Cloudflare's location metadata and truncates the User-Agent", () => {
    const headers = new Headers({ "User-Agent": "x".repeat(USER_AGENT_MAX + 50) });
    expect(
      deviceInfo(headers, { country: "DE", city: "Berlin", asn: 3320, asOrganization: "DTAG" }),
    ).toEqual({
      userAgent: "x".repeat(USER_AGENT_MAX),
      country: "DE",
      city: "Berlin",
      asn: 3320,
      asOrg: "DTAG",
    });
    expect(deviceInfo(new Headers(), { asn: "x", city: " " })).toEqual({
      userAgent: null,
      country: null,
      city: null,
      asn: null,
      asOrg: null,
    });
    expect(deviceInfo(new Headers(), undefined).country).toBeNull();
  });
});

describe("GET /api/addons/:id/devices", () => {
  it("lists the addon's devices newest first; 404 for an unknown addon", async () => {
    const { h, addon, manifest } = await setup();
    await h.call(manifest, from(IP), O);
    h.setNow(T0 + 5000);
    await h.call(manifest, from(V6), O);
    const res = await h.call(`/api/addons/${addon.id}/devices`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = (await res.json()) as AddonDevices;
    expect(body.addonId).toBe(addon.id);
    expect(body.devices.map((d) => d.ip)).toEqual([V6, IP]);
    expect((await h.call("/api/addons/nope/devices")).status).toBe(404);
  });

  it("an addon's devices go with it", async () => {
    const { h, addon, manifest } = await setup();
    await h.call(manifest, from(IP), O);
    expect((await h.call(`/api/addons/${addon.id}`, { method: "DELETE" })).status).toBe(200);
    expect(await h.repo.listDevices(addon.id)).toEqual([]);
    expect(h.repo.deviceStore.devices.size).toBe(0);
  });
});
