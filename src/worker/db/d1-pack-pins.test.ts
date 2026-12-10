/**
 * Pack pins (migration 0011) on the real SQL through Node's SQLite, and the in-memory store
 * the route tests use, held to the same behaviour.
 */
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { describe, expect, it } from "vite-plus/test";
import { D1Repo } from "./d1-repo.ts";
import { MemoryRepo } from "./memory-repo.ts";
import type { Repo } from "./repo.ts";
import { adapter, freshDb } from "./sqlite-test.ts";

const T0 = "2026-12-01T10:00:00.000Z";
const T1 = "2026-12-02T10:00:00.000Z";
const PACK = "A".repeat(40);
const OTHER = "b".repeat(40);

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

describe.each([
  ["D1Repo", () => seeded(new D1Repo(adapter(freshDb())))],
  ["MemoryRepo", () => seeded(new MemoryRepo())],
])("%s pack pins", (_name, make) => {
  it("remembers one pack per addon + show (lowercase), the latest play wins", async () => {
    const repo = await make();
    await repo.setPackPin("ad1", "tt1", PACK, T0);
    expect(await repo.packPin("ad1", "tt1", T0)).toBe(PACK.toLowerCase());
    // other show, other addon: nothing
    expect(await repo.packPin("ad1", "tt2", T0)).toBeNull();
    expect(await repo.packPin("ad2", "tt1", T0)).toBeNull();
    await repo.setPackPin("ad1", "tt1", OTHER, T1);
    expect(await repo.packPin("ad1", "tt1", T0)).toBe(OTHER);
  });

  it("clears with null and ignores pins played before `since`", async () => {
    const repo = await make();
    await repo.setPackPin("ad1", "tt1", PACK, T0);
    expect(await repo.packPin("ad1", "tt1", T1)).toBeNull();
    await repo.setPackPin("ad1", "tt1", null, T1);
    expect(await repo.packPin("ad1", "tt1", T0)).toBeNull();
    // clearing a show without a pin is a no-op
    await repo.setPackPin("ad1", "tt9", null, T1);
  });

  it("retention deletes old pins; deleting the addon deletes its pins", async () => {
    const repo = await make();
    await repo.setPackPin("ad1", "tt1", PACK, T0);
    await repo.setPackPin("ad1", "tt2", PACK, T1);
    await repo.setPackPin("ad2", "tt1", OTHER, T1);
    expect(await repo.deletePackPinsBefore(T1)).toBe(1);
    expect(await repo.packPin("ad1", "tt1", T0)).toBeNull();
    expect(await repo.packPin("ad1", "tt2", T0)).toBe(PACK.toLowerCase());
    expect(await repo.deleteAddon("ad1")).toBe(true);
    expect(await repo.packPin("ad1", "tt2", T0)).toBeNull();
    expect(await repo.packPin("ad2", "tt1", T0)).toBe(OTHER);
  });
});
