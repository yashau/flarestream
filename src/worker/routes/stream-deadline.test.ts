/**
 * The stream route's deadline (deadline.ts, search-run.ts): whatever is slow (a source, the
 * debrid cache check, the meta), the list leaves by STREAM_DEADLINE_MS with what is known,
 * marked for a short client cache; the search finishes after the response and the next
 * request gets the complete list.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { StremioStream } from "../core/types.ts";
import { PARTIAL_CLIENT_MAX_AGE_S, STREAM_DEADLINE_MS } from "../deadline.ts";
import { FRESHNESS } from "../freshness.ts";
import {
  release,
  seedOwnAddon,
  slowHarness,
  streamTitles,
  timedGet,
  type Slowness,
} from "./deadline-fakes.ts";
import { INDEXER_SOURCE_ID, T0 } from "./test-fakes.ts";

const HASH_A = "a".repeat(40);
const HASH_B = "b".repeat(40);
const HASH_C = "c".repeat(40);
const FAST_A = release("Breaking.Bad.S01E02.2160p.WEB-DL", HASH_A);
const SLOW_C = release("Breaking.Bad.S01E02.1080p.BluRay", HASH_C);
const PATH = (token: string) => `/u/${token}/stream/series/tt0903747:1:2.json`;
/** SAMPLE_META has no air dates: a cold title */
const FULL_MAX_AGE_S = FRESHNESS.cold.clientMaxAgeS;

type Body = { streams: StremioStream[]; cacheMaxAge: number };

async function setup(s: Slowness) {
  const h = slowHarness(s);
  const addon = await seedOwnAddon(h);
  const get = async () => {
    const out = await timedGet(h, PATH(addon.token));
    return { ...out, body: (await out.res.json()) as Body };
  };
  return { h, get };
}

const titles = (b: Body) => streamTitles(b.streams);

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("stream route deadline", () => {
  it("answers by the deadline with the fast sources while a slow one runs on", async () => {
    const { get } = await setup({
      metaMs: 300,
      sources: [
        { id: INDEXER_SOURCE_ID, ms: 200, results: [FAST_A] },
        { id: "src-slow", ms: 7_000, results: [SLOW_C] },
      ],
      checkMs: 200,
    });
    const first = await get();
    expect(first.ms).toBeLessThanOrEqual(STREAM_DEADLINE_MS);
    expect(titles(first.body)).toEqual([FAST_A.title]);
    // one info row says more may come: last, so autoplay never takes it over a stream
    expect(first.body.streams).toHaveLength(2);
    expect(first.body.streams[0]?.description).toBe(FAST_A.title);
    expect(first.body.streams[1]?.description).toBe(
      "More results are still loading\nReopen in about 15 s for the full list.",
    );
    expect(first.body.streams[1]?.behaviorHints?.bingeGroup).toBeUndefined();
    expect(first.body.cacheMaxAge).toBe(PARTIAL_CLIENT_MAX_AGE_S);
    expect(first.res.headers.get("cache-control")).toBe(
      `private, max-age=${PARTIAL_CLIENT_MAX_AGE_S}`,
    );

    // the slow source finishes after the response and the complete list is stored
    await first.background();
    const next = await get();
    expect(next.ms).toBeLessThan(100);
    expect(titles(next.body)).toEqual([SLOW_C.title, FAST_A.title].sort());
    expect(next.body.cacheMaxAge).toBe(FULL_MAX_AGE_S);
  });

  it("answers by the deadline when the cache check is slow, with what is known cached", async () => {
    const { h, get } = await setup({
      sources: [
        {
          id: INDEXER_SOURCE_ID,
          ms: 100,
          // the source says A is cached; B is unknown until the check answers
          results: [
            release(FAST_A.title, HASH_A, { cached: true }),
            release("Breaking.Bad.S01E02.720p.WEB-DL", HASH_B),
          ],
        },
      ],
      checkMs: 6_000,
    });
    const first = await get();
    expect(first.ms).toBeLessThanOrEqual(STREAM_DEADLINE_MS);
    // cachedOnly: the unknown one waits for the check
    expect(titles(first.body)).toEqual([FAST_A.title]);
    expect(first.body.cacheMaxAge).toBe(PARTIAL_CLIENT_MAX_AGE_S);

    await first.background();
    const next = await get();
    expect(titles(next.body)).toEqual([FAST_A.title, "Breaking.Bad.S01E02.720p.WEB-DL"].sort());
    expect(next.body.cacheMaxAge).toBe(FULL_MAX_AGE_S);
    // the full search reused the early pass's request instead of asking again
    expect(h.integ.availability).toHaveBeenCalledTimes(1);
  });

  it("says it is still searching when the meta is slower than the deadline", async () => {
    const { get } = await setup({
      metaMs: 5_000,
      sources: [{ id: INDEXER_SOURCE_ID, ms: 100, results: [FAST_A] }],
    });
    const first = await get();
    expect(first.ms).toBeLessThanOrEqual(STREAM_DEADLINE_MS);
    expect(first.body.streams).toHaveLength(1);
    expect(first.body.streams[0]?.description).toMatch(/^First search for this episode\n/);
    expect(first.body.cacheMaxAge).toBe(PARTIAL_CLIENT_MAX_AGE_S);

    await first.background();
    const next = await get();
    expect(titles(next.body)).toEqual([FAST_A.title]);
    expect(next.body.cacheMaxAge).toBe(FULL_MAX_AGE_S);
  });

  it("serves a search done in time in full, stores it, and does not search again", async () => {
    const { h, get } = await setup({
      metaMs: 300,
      sources: [{ id: INDEXER_SOURCE_ID, ms: 500, results: [FAST_A, SLOW_C] }],
      checkMs: 300,
    });
    const first = await get();
    expect(first.ms).toBeLessThan(STREAM_DEADLINE_MS);
    expect(titles(first.body)).toEqual([FAST_A.title, SLOW_C.title].sort());
    expect(first.body.cacheMaxAge).toBe(FULL_MAX_AGE_S);
    await first.background();
    const next = await get();
    expect(titles(next.body)).toEqual(titles(first.body));
    expect(h.integ.resolveMeta).toHaveBeenCalledTimes(1);
    expect(h.integ.availability).toHaveBeenCalledTimes(1);
  });
});
