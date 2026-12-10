import { describe, expect, it, vi } from "vite-plus/test";
import { MemoryRepo } from "./db/memory-repo.ts";
import type { LibraryAdmin } from "./debrid/library-admin.ts";
import { DEVICE_RETENTION_DAYS } from "./routes/devices.ts";
import { makeEnv, seedAddon } from "./routes/test-fakes.ts";
import {
  DAILY_CRON,
  EVENT_RETENTION_DAYS,
  IMPORT_CRON,
  runRetention,
  runScheduled,
} from "./scheduled.ts";
import { PACK_PIN_TTL_DAYS } from "./pack-pin.ts";
import { LEARNED_RETENTION_DAYS } from "./sources/learned.ts";
import type { AppEnv } from "./lib/env.ts";
import type { WarmItem } from "./warmup.ts";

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

  it(`forgets addon devices not seen for ${DEVICE_RETENTION_DAYS} days`, async () => {
    const repo = new MemoryRepo();
    const addon = await seedAddon(repo);
    const now = Date.parse("2026-12-10T03:17:00.000Z");
    const day = 86_400_000;
    for (const [ip, age] of [
      ["198.51.100.1", 91],
      ["198.51.100.2", 89],
    ] as const) {
      await repo.recordDevice({
        addonId: addon.id,
        ip,
        at: new Date(now - age * day).toISOString(),
        requests: 1,
        plays: 0,
        userAgent: null,
        country: null,
        city: null,
        asn: null,
        asOrg: null,
      });
    }
    await runRetention(repo, now);
    expect((await repo.listDevices(addon.id)).map((d) => d.ip)).toEqual(["198.51.100.2"]);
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

describe("runScheduled", () => {
  it("the daily cron also runs the opt-in library clean-up; the import cron doesn't", async () => {
    const repo = new MemoryRepo();
    const now = Date.parse("2026-12-10T03:17:00.000Z");
    await repo.recordLibraryAdd({
      accountId: "acc1",
      itemId: "1",
      hash: "a".repeat(40),
      title: null,
      addedAt: "2026-11-01T00:00:00.000Z",
      playedAt: "2026-11-01T00:00:00.000Z",
    });
    await repo.setCleanupSetting("acc1", { enabled: true, days: 14 });
    const removed: string[] = [];
    const admin: LibraryAdmin = {
      list: async () => [{ id: "1", hash: "a".repeat(40), name: "x", finished: true }],
      remove: async (id) => {
        removed.push(id);
      },
    };
    const open = vi.fn(async () => admin);
    const env = makeEnv();
    await runScheduled(IMPORT_CRON, env, repo, now, {}, open);
    expect(open).not.toHaveBeenCalled();
    await runScheduled(DAILY_CRON, env, repo, now, {}, open);
    expect(removed).toEqual(["1"]);
  });

  it("every cron event warms the deploy's caches first, with the deploy-scoped env", async () => {
    const repo = new MemoryRepo();
    const now = Date.parse("2026-12-10T03:17:00.000Z");
    const env = makeEnv({ CF_VERSION_METADATA: { id: "v9" } });
    const order: string[] = [];
    const warmup = vi.fn(async (e: AppEnv): Promise<WarmItem[]> => {
      order.push("warm");
      await e.CACHE.put("probe", "1");
      return [];
    });
    const open = vi.fn(async () => {
      order.push("cleanup");
      return null;
    });
    await repo.setCleanupSetting("acc1", { enabled: true, days: 14 });
    await repo.recordLibraryAdd({
      accountId: "acc1",
      itemId: "1",
      hash: "a".repeat(40),
      title: null,
      addedAt: "2026-11-01T00:00:00.000Z",
      playedAt: "2026-11-01T00:00:00.000Z",
    });
    await runScheduled(IMPORT_CRON, env, repo, now, {}, open, warmup);
    await runScheduled(DAILY_CRON, env, repo, now, {}, open, warmup);
    expect(warmup).toHaveBeenCalledTimes(2);
    expect(order).toEqual(["warm", "warm", "cleanup"]);
    expect(env.kv.store.has("deploy:v9:probe")).toBe(true);
  });
});
