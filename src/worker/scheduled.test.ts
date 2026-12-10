import { describe, expect, it } from "vite-plus/test";
import { MemoryRepo } from "./db/memory-repo.ts";
import { EVENT_RETENTION_DAYS, runRetention } from "./scheduled.ts";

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
