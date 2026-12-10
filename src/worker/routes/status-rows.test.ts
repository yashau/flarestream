import { describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import type { Availability, StremioStream } from "../core/types.ts";
import { DebridError } from "../debrid/common.ts";
import { FRESHNESS } from "../freshness.ts";
import { STATUS_VIDEOS } from "./status.ts";
import { API_KEY, harness, seedAccount, seedAddon, TEST_ORIGIN } from "./test-fakes.ts";

const O = TEST_ORIGIN;
const EPISODE = "/stream/series/tt0903747:1:2.json";

interface Body {
  streams: StremioStream[];
  cacheMaxAge?: number;
}

async function streams(h: ReturnType<typeof harness>, token: string) {
  const res = await h.call(`/u/${token}${EPISODE}`, {}, O);
  return { res, body: (await res.json()) as Body };
}

/** the description's first line, i.e. the row's title */
const title = (s: StremioStream | undefined) => s?.description.split("\n")[0];

describe("status rows in the stream list", () => {
  it("a switched-off addon answers one row that plays the 'switched off' video", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo, { enabled: false });
    const { res, body } = await streams(h, addon.token);
    expect(res.status).toBe(200);
    expect(body.streams).toHaveLength(1);
    expect(title(body.streams[0])).toBe("This addon is switched off");
    expect(body.streams[0]?.url).toBe(`${O}${STATUS_VIDEOS.disabled}`);
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=60");
    expect(h.integ.search).not.toHaveBeenCalled();
    // unknown tokens still look like nothing is there
    expect((await h.call(`/u/${"x".repeat(43)}${EPISODE}`, {}, O)).status).toBe(404);
  });

  it("an addon without a usable debrid account says so", async () => {
    const h = harness();
    await seedAccount(h.repo, { apiKeyEnc: "not-a-ciphertext" });
    const addon = await seedAddon(h.repo);
    const { body } = await streams(h, addon.token);
    expect(body.streams.map(title)).toEqual(["No working debrid account"]);
    expect(body.streams[0]?.url).toBe(`${O}${STATUS_VIDEOS.error}`);
  });

  it("says nothing was found when no source had the title", async () => {
    const h = harness();
    h.integ.search.mockResolvedValue([]);
    const addon = await seedAddon(h.repo);
    const { body } = await streams(h, addon.token);
    expect(body.streams.map(title)).toEqual(["No streams found"]);
    expect(body.streams[0]?.url).toBe(`${O}${STATUS_VIDEOS.notFound}`);
    expect(body.cacheMaxAge).toBe(60);
  });

  it("says how many matching results the filters hid", async () => {
    const h = harness();
    // cached-only addon, nothing cached: both Breaking Bad results are filtered out (the
    // third result is another show and doesn't count)
    h.integ.availability.mockImplementation(
      async (hashes) => new Map<string, Availability>(hashes.map((x) => [x, { cached: false }])),
    );
    const addon = await seedAddon(h.repo, { filters: { ...DEFAULT_FILTERS, cachedOnly: true } });
    const { body } = await streams(h, addon.token);
    expect(body.streams).toHaveLength(1);
    expect(title(body.streams[0])).toBe("All streams filtered out");
    expect(body.streams[0]?.description).toContain("Found 2 results");
    expect(body.streams[0]?.url).toBe(`${O}${STATUS_VIDEOS.filtered}`);
  });

  it("explains a debrid provider that is down instead of blaming the filters", async () => {
    const h = harness();
    h.integ.availability.mockRejectedValue(new DebridError("TorBox did not respond", "network"));
    const addon = await seedAddon(h.repo, { filters: { ...DEFAULT_FILTERS, cachedOnly: true } });
    const { body } = await streams(h, addon.token);
    expect(body.streams.map(title)).toEqual(["TorBox is down"]);
    expect(body.streams[0]?.url).toBe(`${O}${STATUS_VIDEOS.down}`);
  });

  it("a rejected key leads the list and leaks nothing", async () => {
    const h = harness();
    h.integ.availability.mockRejectedValue(
      new DebridError(`TorBox rejected the API key ${API_KEY} (HTTP 401)`, "auth", "BAD_TOKEN"),
    );
    const addon = await seedAddon(h.repo, { filters: { ...DEFAULT_FILTERS, cachedOnly: false } });
    const { body } = await streams(h, addon.token);
    expect(body.streams.length).toBeGreaterThan(1);
    expect(title(body.streams[0])).toBe("TorBox key rejected");
    expect(body.streams[0]?.url).toBe(`${O}${STATUS_VIDEOS.invalidKey}`);
    expect(JSON.stringify(body)).not.toContain(API_KEY);
    expect(JSON.stringify(body)).not.toContain("BAD_TOKEN");
    // the cached copy of the list keeps the row
    const again = await streams(h, addon.token);
    expect(title(again.body.streams[0])).toBe("TorBox key rejected");
    expect(h.integ.search).toHaveBeenCalledTimes(1);
  });

  it("an expired plan seen while reading the library is reported", async () => {
    const h = harness();
    const createSource = h.integ.factories.createSource.bind(h.integ.factories);
    h.integ.factories.createSource = (spec, ctx) =>
      spec.kind === "debrid-library"
        ? {
            id: spec.id,
            search: vi.fn(async () => {
              throw new DebridError("Real-Debrid error (HTTP 403)", "subscription", "9");
            }),
          }
        : createSource(spec, ctx);
    h.integ.search.mockResolvedValue([]);
    await seedAccount(h.repo, { provider: "realdebrid", name: "RD" });
    const addon = await seedAddon(h.repo);
    const { body } = await streams(h, addon.token);
    expect(body.streams.map(title)).toEqual(["Real-Debrid subscription expired"]);
    expect(body.streams[0]?.url).toBe(`${O}${STATUS_VIDEOS.subscription}`);
  });

  it("adds no row to a healthy list", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const { body, res } = await streams(h, addon.token);
    expect(body.streams.length).toBeGreaterThan(0);
    expect(body.streams.every((s) => !s.url.includes("/status/"))).toBe(true);
    // the list's own caching (a cold title: SAMPLE_META has no recent dates), not the status row's
    expect(res.headers.get("Cache-Control")).toContain(`max-age=${FRESHNESS.cold.clientMaxAgeS}`);
  });
});
