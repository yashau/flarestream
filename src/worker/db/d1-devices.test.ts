/**
 * Addon devices (migration 0017) on the real SQL through Node's SQLite, and the in-memory store
 * the route tests use, held to the same behaviour.
 */
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { describe, expect, it } from "vite-plus/test";
import { D1Repo } from "./d1-repo.ts";
import type { DeviceSighting } from "./device-store.ts";
import { MemoryRepo } from "./memory-repo.ts";
import type { Repo } from "./repo.ts";
import { adapter, freshDb, type NodeDb } from "./sqlite-test.ts";

const T0 = "2026-12-01T10:00:00.000Z";
const T1 = "2026-12-02T10:00:00.000Z";
const T2 = "2026-12-03T10:00:00.000Z";
const V6 = "2001:db8::7";

async function seeded(repo: Repo): Promise<Repo> {
  await repo.insertAccount({
    id: "acc1",
    name: "TorBox",
    provider: "torbox",
    apiKeyEnc: "enc",
    keyHint: "abcd",
    createdAt: T0,
    maxAddons: 3,
    ownerUserId: "bootstrap",
  });
  for (const id of ["ad1", "ad2"]) {
    await repo.insertAddon({
      id,
      token: `tok-${id}`,
      name: "FlareStream",
      recipient: id,
      note: "",
      enabled: true,
      debridAccountId: "acc1",
      templateId: null,
      filters: DEFAULT_FILTERS,
      createdAt: T0,
      updatedAt: T0,
      lastSeenAt: null,
      ownerUserId: "bootstrap",
    });
  }
  return repo;
}

const sighting = (over: Partial<DeviceSighting> = {}): DeviceSighting => ({
  addonId: "ad1",
  ip: "203.0.113.7",
  at: T0,
  requests: 1,
  plays: 0,
  userAgent: "Stremio/1.0",
  country: "NL",
  city: "Amsterdam",
  asn: 64500,
  asOrg: "Example Net",
  ...over,
});

describe.each([
  ["D1Repo", () => seeded(new D1Repo(adapter(freshDb())))],
  ["MemoryRepo", () => seeded(new MemoryRepo())],
])("%s addon devices", (_name, make) => {
  it("adds up counts per addon + IP and keeps the first and latest sighting", async () => {
    const repo = await make();
    await repo.recordDevice(sighting({ requests: 3 }));
    await repo.recordDevice(
      sighting({ at: T1, requests: 2, plays: 1, userAgent: "Nuvio/2.0", city: null }),
    );
    // an older write arriving late never moves last_seen back
    await repo.recordDevice(sighting({ at: T0, requests: 1, userAgent: null }));
    expect(await repo.listDevices("ad1")).toEqual([
      {
        ip: "203.0.113.7",
        firstSeen: T0,
        lastSeen: T1,
        requests: 6,
        plays: 1,
        userAgent: "Nuvio/2.0",
        country: "NL",
        city: "Amsterdam",
        asn: 64500,
        asOrg: "Example Net",
      },
    ]);
    expect(await repo.listDevices("ad2")).toEqual([]);
  });

  it("lists newest first; IPv6 stored as-is", async () => {
    const repo = await make();
    await repo.recordDevice(sighting({ ip: "198.51.100.1", at: T0 }));
    await repo.recordDevice(sighting({ ip: V6, at: T2 }));
    await repo.recordDevice(sighting({ ip: "203.0.113.7", at: T1 }));
    expect((await repo.listDevices("ad1")).map((d) => d.ip)).toEqual([
      V6,
      "203.0.113.7",
      "198.51.100.1",
    ]);
  });

  it("ignores a sighting of an addon that no longer exists", async () => {
    const repo = await make();
    await repo.recordDevice(sighting({ addonId: "gone" }));
    expect(await repo.listDevices("gone")).toEqual([]);
  });

  it("retention deletes devices last seen before the cutoff", async () => {
    const repo = await make();
    await repo.recordDevice(sighting({ ip: "198.51.100.1", at: T0 }));
    await repo.recordDevice(sighting({ ip: "198.51.100.2", at: T2 }));
    await repo.recordDevice(sighting({ addonId: "ad2", ip: "198.51.100.3", at: T0 }));
    expect(await repo.deleteDevicesBefore(T1)).toBe(2);
    expect((await repo.listDevices("ad1")).map((d) => d.ip)).toEqual(["198.51.100.2"]);
    expect(await repo.listDevices("ad2")).toEqual([]);
  });

  it("deleting the addon deletes its devices", async () => {
    const repo = await make();
    await repo.recordDevice(sighting());
    await repo.recordDevice(sighting({ addonId: "ad2" }));
    expect(await repo.deleteAddon("ad1")).toBe(true);
    expect(await repo.listDevices("ad1")).toEqual([]);
    expect(await repo.listDevices("ad2")).toHaveLength(1);
  });
});

describe("addon_devices foreign key", () => {
  it("cascades on a direct addon delete", async () => {
    const db: NodeDb = freshDb();
    const repo = await seeded(new D1Repo(adapter(db)));
    await repo.recordDevice(sighting());
    db.exec("DELETE FROM addons WHERE id = 'ad1'");
    expect(db.prepare("SELECT count(*) AS n FROM addon_devices").get()).toEqual({ n: 0 });
  });
});
