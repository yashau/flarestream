import { describe, expect, it } from "vite-plus/test";
import { MemoryRepo } from "./db/memory-repo.ts";
import { EVENT_RETENTION_DAYS, runRetention } from "./scheduled.ts";
import { PACK_PIN_TTL_DAYS } from "./pack-pin.ts";
import { LEARNED_RETENTION_DAYS } from "./sources/learned.ts";

describe("runRetention", () => {
  it(`deletes events older than ${EVENT_RETENTION_DAYS} days`, async () => {
    const repo = new MemoryRepo();
    const now = Date.parse("2026-12-10T03:17:00.000Z");
    const day = 86_400_000;
    for (const ageDays of [400, 181, 180.5, 179, 1]) {
      await repo.insertEvent({
        addonId: "a",
        kind: "search",
        at: new Date(now - ageDays * day).toISOString(),
      });
    }
    expect(await runRetention(repo, now)).toBe(3);
    expect(repo.events.map((e) => (now - Date.parse(e.at)) / day)).toEqual([179, 1]);
  });

  it(`forgets learned hashes not seen for ${LEARNED_RETENTION_DAYS} days`, async () => {
    const repo = new MemoryRepo();
    const now = Date.parse("2026-12-10T03:17:00.000Z");
    const day = 86_400_000;
    const entry = (hash: string) => ({
      infoHash: hash,
      title: "x",
      sizeBytes: null,
      seeders: null,
      resolution: "unknown",
      source: "unknown",
      codec: "unknown",
      group: null,
      origins: [],
      matches: [],
    });
    for (const [hash, age] of [
      ["a".repeat(40), 200],
      ["b".repeat(40), 179],
    ] as const) {
      const at = new Date(now - age * day).toISOString();
      await repo.learnHashes([entry(hash)], at, at);
    }
    await runRetention(repo, now);
    expect([...repo.learned.hashes.keys()]).toEqual(["b".repeat(40)]);
  });

  it(`forgets pack pins last played over ${PACK_PIN_TTL_DAYS} days ago`, async () => {
    const repo = new MemoryRepo();
    const now = Date.parse("2026-12-10T03:17:00.000Z");
    const day = 86_400_000;
    await repo.setPackPin("a", "tt1", "a".repeat(40), new Date(now - 31 * day).toISOString());
    await repo.setPackPin("a", "tt2", "b".repeat(40), new Date(now - 29 * day).toISOString());
    await runRetention(repo, now);
    expect([...repo.pins.pins.keys()]).toEqual(["a|tt2"]);
  });

  it("deletes expired failed-hash marks", async () => {
    const repo = new MemoryRepo();
    const now = Date.parse("2026-12-10T03:17:00.000Z");
    const iso = (ms: number) => new Date(ms).toISOString();
    const at = iso(now - 10 * 86_400_000);
    await repo.recordFailedHash({
      hash: "a".repeat(40),
      reason: "failed",
      until: iso(now - 1),
      at,
    });
    await repo.recordFailedHash({
      hash: "b".repeat(40),
      reason: "blocked",
      until: iso(now + 1),
      at,
    });
    await runRetention(repo, now);
    expect([...repo.failed.keys()]).toEqual(["b".repeat(40)]);
  });
});
