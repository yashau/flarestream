/**
 * The second cache-check round under the stream route's deadline: it runs when it fits,
 * else it is skipped (the answer is partial) and runs in the full search after the response.
 * Which releases the round asks for is check-select.ts's business: here it is fixed, so the
 * test is about the timing only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { PreviewResult } from "@shared/api.ts";
import type { Candidate, StremioStream } from "../core/types.ts";
import { PARTIAL_CLIENT_MAX_AGE_S, STREAM_DEADLINE_MS } from "../deadline.ts";
import { release, seedOwnAddon, slowHarness, timedGet } from "./deadline-fakes.ts";
import { fakeEngine, INDEXER_SOURCE_ID, T0 } from "./test-fakes.ts";

const round = vi.hoisted(() => ({ extra: [] as Candidate[] }));
vi.mock("../check-select.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../check-select.ts")>();
  return { ...real, secondRound: () => round.extra };
});

const FIRST = ["2160p", "1080p", "720p"].map((res, i) =>
  release(`Breaking.Bad.S01E02.${res}.WEB-DL`, String(i + 1).repeat(40)),
);
// other sizes: not twins of the first ones (same-release.ts)
const EXTRA = ["2160p", "1080p"].map((res, i) =>
  release(`Breaking.Bad.S01E02.${res}.BluRay`, String(i + 5).repeat(40), {
    sizeBytes: 9_000_000_000 + i,
  }),
);
const titles = (streams: StremioStream[]) => streams.map((s) => s.description).sort();

async function setup(checkMs: number) {
  round.extra = EXTRA.map((result) => ({
    infoHash: result.infoHash ?? "",
    result,
    parsed: fakeEngine.parseRelease(result.title),
    cached: null,
  }));
  const h = slowHarness({ sources: [{ id: INDEXER_SOURCE_ID, ms: 100, results: FIRST }], checkMs });
  const addon = await seedOwnAddon(h);
  const get = async () => {
    const out = await timedGet(h, `/u/${addon.token}/stream/series/tt0903747:1:2.json`);
    const body = (await out.res.json()) as { streams: StremioStream[]; cacheMaxAge: number };
    return { ...out, body };
  };
  return { h, addon, get };
}

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("second cache-check round under the deadline", () => {
  it("runs before the answer when it fits", async () => {
    const { h, get } = await setup(300);
    const first = await get();
    expect(h.integ.availability).toHaveBeenCalledTimes(2);
    expect(first.ms).toBeLessThan(STREAM_DEADLINE_MS);
    expect(first.body.streams).toHaveLength(5);
    expect(first.body.cacheMaxAge).not.toBe(PARTIAL_CLIENT_MAX_AGE_S);
  });

  it("is skipped when it would not fit, and runs after the response", async () => {
    // the first round ends 2.1 s in: 1.35 s left before ranking, less than 1.5 × 2 s
    const { h, get } = await setup(2_000);
    const first = await get();
    expect(first.ms).toBeLessThanOrEqual(STREAM_DEADLINE_MS);
    expect(titles(first.body.streams)).toEqual(FIRST.map((r) => r.title).sort());
    expect(first.body.cacheMaxAge).toBe(PARTIAL_CLIENT_MAX_AGE_S);

    await first.background();
    // the full search asked only for the second round's releases
    expect(h.integ.availability).toHaveBeenCalledTimes(2);
    expect(h.integ.availability.mock.calls[1]?.[0]).toEqual(EXTRA.map((r) => r.infoHash));
    const next = await get();
    expect(next.body.streams).toHaveLength(5);
    expect(next.body.cacheMaxAge).not.toBe(PARTIAL_CLIENT_MAX_AGE_S);
  });

  it("is never sent by the early pass when it would not fit (preview timings)", async () => {
    const { h, addon } = await setup(2_000);
    const out = await timedGet(
      h,
      `/api/addons/${addon.id}/preview?type=series&id=tt0903747:1:2&timings=1&deadline=1`,
      "http://localhost:8787",
    );
    const body = (await out.res.json()) as PreviewResult;
    await out.background();
    expect(body.partial).toBe(true);
    const early = body.timings?.filter((t) => t.stage.startsWith("early/check:"));
    expect(early?.map((t) => [t.stage, t.detail])).toEqual([
      ["early/check:1", "3 hashes (3 new), 3 cached, 3 files, ~343 B"],
      ["early/check:2", "skipped: 2 hashes, out of time"],
    ]);
  });
});
