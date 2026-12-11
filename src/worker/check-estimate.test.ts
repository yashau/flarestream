import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  CHECK_ESTIMATE_DEFAULT_MS,
  CHECK_ESTIMATE_MAX_MS,
  CHECK_ESTIMATE_MIN_MS,
  checkEstimateMs,
  nextCheckTime,
  readCheckTime,
  saveCheckTime,
} from "./check-estimate.ts";
import type { Availability, DebridProvider } from "./core/types.ts";
import { memoCheck } from "./search-run.ts";
import { MemoryKv } from "./routes/test-fakes.ts";

const T = Date.parse("2026-12-10T12:00:00Z");

describe("cache-check time estimate", () => {
  it("sets the default aside until a check was measured, then the average with headroom", () => {
    expect(checkEstimateMs(null)).toBe(CHECK_ESTIMATE_DEFAULT_MS);
    expect(checkEstimateMs({ avgMs: 1_000, at: T })).toBe(1_200);
    expect(checkEstimateMs({ avgMs: 10, at: T })).toBe(CHECK_ESTIMATE_MIN_MS);
    expect(checkEstimateMs({ avgMs: 9_000, at: T })).toBe(CHECK_ESTIMATE_MAX_MS);
  });

  it("averages new samples in, and rewrites only when it moved or got old", () => {
    expect(nextCheckTime(null, [], T)).toBeNull();
    expect(nextCheckTime(null, [1_100], T)).toEqual({ avgMs: 1_100, at: T });
    const prev = { avgMs: 1_000, at: T };
    expect(nextCheckTime(prev, [2_000], T + 1_000)).toEqual({ avgMs: 1_300, at: T + 1_000 });
    // a 30 ms change is under a tenth: not worth a KV write
    expect(nextCheckTime(prev, [1_100], T + 1_000)).toBeNull();
    expect(nextCheckTime(prev, [1_100], T + 3_600_000)).toEqual({
      avgMs: 1_030,
      at: T + 3_600_000,
    });
  });

  it("is stored per provider and read back", async () => {
    const kv = new MemoryKv();
    const ns = kv as unknown as KVNamespace;
    expect(await readCheckTime(ns, "torbox")).toBeNull();
    await saveCheckTime(ns, "torbox", null, [900], T);
    expect(await readCheckTime(ns, "torbox")).toEqual({ avgMs: 900, at: T });
    expect(await readCheckTime(ns, "realdebrid")).toBeNull();
    expect(await readCheckTime(undefined, "torbox")).toBeNull();
  });
});

describe("memoCheck under a deadline", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: T });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const slowProvider = (ms: (hashes: string[]) => number) => {
    const calls: string[][] = [];
    const provider: DebridProvider = {
      id: "torbox",
      checkAvailability: async (hashes) => {
        calls.push(hashes);
        await new Promise((r) => setTimeout(r, ms(hashes)));
        return new Map<string, Availability>(hashes.map((h) => [h, { cached: true }]));
      },
      resolve: async () => ({ status: "error", message: "unused" }),
      test: async () => ({ ok: true, detail: "" }),
    };
    return { provider, calls };
  };

  it("gives the answers in by `by` and leaves the late ones out; each hash is asked once", async () => {
    // the early request answers in 500 ms, the later one in 2 s
    const { provider, calls } = slowProvider((h) => (h.includes("a") ? 500 : 2_000));
    const timed: number[] = [];
    const check = memoCheck(
      () => provider,
      Date.now,
      (ms) => timed.push(ms),
    );
    void check.ask(["a"]);
    const got = check.ask(["a", "b"], T + 1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    const answer = await got;
    expect([...answer.answers.keys()]).toEqual(["a"]);
    expect(answer.complete).toBe(false);
    expect(calls).toEqual([["a"], ["b"]]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await check.ask(["a", "b"], T)).toEqual({
      answers: new Map([
        ["a", { cached: true }],
        ["b", { cached: true }],
      ]),
      complete: true,
    });
    expect(calls).toHaveLength(2);
    expect(timed).toEqual([500, 2_000]);
  });
});
