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
});
