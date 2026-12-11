/**
 * Latency harness: a cold search with the stage times seen live after a deploy (every cache
 * empty), on fake timers, through the admin preview's ?timings=1. Without the deadline the
 * answer waits for the slowest source and every cache check after it (the 9-17 s seen live);
 * under the stream route's deadline (?deadline=1) it leaves within STREAM_DEADLINE_MS.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { PreviewResult, PreviewTiming } from "@shared/api.ts";
import { STREAM_DEADLINE_MS } from "../deadline.ts";
import { release, seedOwnAddon, slowHarness, timedGet } from "./deadline-fakes.ts";
import { INDEXER_SOURCE_ID, T0 } from "./test-fakes.ts";
import { ADMIN, ALICE, world } from "./test-users.ts";

const META_MS = 1_500;
const FAST_MS = 1_000;
const SLOW_MS = 7_500;
const CHECK_MS = 900;

async function coldPreview(query: string) {
  const h = slowHarness({
    metaMs: META_MS,
    sources: [
      {
        id: INDEXER_SOURCE_ID,
        ms: FAST_MS,
        results: [release("Breaking.Bad.S01E02.2160p.WEB-DL", "a".repeat(40))],
      },
      {
        id: "src-slow",
        ms: SLOW_MS,
        results: [release("Breaking.Bad.S01E02.1080p.BluRay", "c".repeat(40))],
      },
    ],
    checkMs: CHECK_MS,
  });
  const addon = await seedOwnAddon(h);
  const out = await timedGet(
    h,
    `/api/addons/${addon.id}/preview?type=series&id=tt0903747:1:2&timings=1${query}`,
    "http://localhost:8787",
  );
  expect(out.res.status).toBe(200);
  const body = (await out.res.json()) as PreviewResult;
  // let the search left running finish before the clock goes back to real time
  await out.background();
  const stage = (name: string): PreviewTiming => {
    const t = body.timings?.find((x) => x.stage === name);
    if (!t) throw new Error(`no timing for ${name}: ${JSON.stringify(body.timings)}`);
    return t;
  };
  return { body, ms: out.ms, stage };
}

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("cold search latency (fake timers)", () => {
  it("without a deadline: meta, then the slowest source, then the cache check, one after another", async () => {
    const { body, ms, stage } = await coldPreview("");
    expect(ms).toBeGreaterThanOrEqual(META_MS + SLOW_MS + CHECK_MS);
    expect(body.streams).toHaveLength(2);
    // (the addon's key is decrypted before the search starts: a few ms)
    const meta = stage("meta");
    expect(meta.atMs).toBeLessThan(50);
    expect(meta.ms).toBe(META_MS);
    const metaEnd = meta.atMs + META_MS;
    expect(stage("source:torznab:Slow1")).toMatchObject({ atMs: metaEnd, ms: SLOW_MS });
    expect(stage("source:torznab:Indexer").ms).toBe(FAST_MS);
    const check = stage("full/check:1");
    expect(check.atMs).toBe(metaEnd + SLOW_MS);
    expect(check.ms).toBe(CHECK_MS);
    expect(check.detail).toMatch(/^2 hashes \(2 new\), 2 cached, 2 files, ~\d+ B$/);
    expect(stage("full/rank").detail).toBe("2 in the pool");
  });

  it("under the stream deadline: answers with the fast source, the slow one runs on", async () => {
    const { body, ms, stage } = await coldPreview("&deadline=1");
    expect(ms).toBeLessThanOrEqual(STREAM_DEADLINE_MS);
    expect(body.partial).toBe(true);
    expect(body.streams.map((s) => s.release)).toEqual(["Breaking.Bad.S01E02.2160p.WEB-DL"]);
    expect(stage("meta").ms).toBe(META_MS);
    expect(stage("early/cut").detail).toMatch(/; 1 results; still running: torznab:Slow1;/);
    expect(stage("early/check:1").ms).toBe(CHECK_MS);
  });
});

describe("preview timings and deadline", () => {
  it("are for admins only, and carry no URLs, tokens or keys", async () => {
    vi.useRealTimers();
    const h = await world();
    const path = "/api/addons/addon-a/preview?type=series&id=tt0903747:1:2";
    expect((await h.as(ALICE, `${path}&timings=1`)).status).toBe(403);
    expect((await h.as(ALICE, `${path}&deadline=1`)).status).toBe(403);
    const plain = (await (await h.as(ADMIN, path)).json()) as PreviewResult;
    expect(plain.timings).toBeUndefined();
    const res = await h.as(ADMIN, `${path}&timings=1`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PreviewResult;
    expect(body.timings?.map((t) => t.stage)).toContain("meta");
    expect(JSON.stringify(body.timings)).not.toMatch(/\/u\/|tok_|secret|https?:/);
  });
});
