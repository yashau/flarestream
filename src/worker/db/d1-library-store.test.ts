/**
 * Library clean-up tables (migration 0013) on the real SQL through Node's SQLite, and the
 * in-memory store the route tests use, held to the same behaviour.
 */
import { describe, expect, it } from "vite-plus/test";
import { D1Repo } from "./d1-repo.ts";
import { DEFAULT_CLEANUP, type LibraryAddRecord } from "./library-store.ts";
import { MemoryRepo } from "./memory-repo.ts";
import type { Repo } from "./repo.ts";
import { adapter, freshDb } from "./sqlite-test.ts";

const T0 = "2026-12-01T10:00:00.000Z";
const T1 = "2026-12-02T10:00:00.000Z";
const T2 = "2026-12-03T10:00:00.000Z";
const H = "A".repeat(40);

async function seeded(repo: Repo): Promise<Repo> {
  for (const id of ["acc1", "acc2"]) {
    await repo.insertAccount({
      id,
      name: id,
      provider: "torbox",
      apiKeyEnc: "enc",
      keyHint: "abcd",
      createdAt: T0,
      maxAddons: 3,
      ownerUserId: "bootstrap",
    });
  }
  return repo;
}

const add = (over: Partial<LibraryAddRecord> = {}): LibraryAddRecord => ({
  accountId: "acc1",
  itemId: "77",
  hash: H,
  title: "Show.S01E02",
  addedAt: T0,
  playedAt: T0,
  ...over,
});

describe.each([
  ["D1Repo", () => seeded(new D1Repo(adapter(freshDb())))],
  ["MemoryRepo", () => seeded(new MemoryRepo())],
])("%s library clean-up store", (_name, make) => {
  it("records what was added (lowercase hash), per account", async () => {
    const repo = await make();
    await repo.recordLibraryAdd(add());
    await repo.recordLibraryAdd(add({ accountId: "acc2", itemId: "9" }));
    expect(await repo.listLibraryAdds("acc1")).toEqual([add({ hash: H.toLowerCase() })]);
    expect((await repo.listLibraryAdds("acc2")).map((r) => r.itemId)).toEqual(["9"]);
  });

  it("a repeat keeps the first added_at; plays move played_at forward only", async () => {
    const repo = await make();
    await repo.recordLibraryAdd(add());
    await repo.recordLibraryAdd(add({ addedAt: T1, playedAt: T1 }));
    await repo.touchLibraryAdd("acc1", H, T2);
    await repo.touchLibraryAdd("acc1", H, T1);
    await repo.touchLibraryAdd("acc2", H, "2027-01-01T00:00:00.000Z");
    const [r] = await repo.listLibraryAdds("acc1");
    expect(r?.addedAt).toBe(T0);
    expect(r?.playedAt).toBe(T2);
  });

  it("forgets records by id", async () => {
    const repo = await make();
    await repo.recordLibraryAdd(add());
    await repo.recordLibraryAdd(add({ itemId: "78" }));
    await repo.forgetLibraryAdds("acc1", ["77"]);
    await repo.forgetLibraryAdds("acc1", []);
    expect((await repo.listLibraryAdds("acc1")).map((r) => r.itemId)).toEqual(["78"]);
  });

  it("clean-up setting: off by default, stored per account, listed when on", async () => {
    const repo = await make();
    expect(await repo.getCleanupSetting("acc1")).toEqual(DEFAULT_CLEANUP);
    expect(DEFAULT_CLEANUP).toEqual({ enabled: false, days: 14 });
    await repo.setCleanupSetting("acc1", { enabled: true, days: 7 });
    await repo.setCleanupSetting("acc2", { enabled: false, days: 30 });
    expect(await repo.getCleanupSetting("acc1")).toEqual({ enabled: true, days: 7 });
    expect(await repo.listCleanupAccounts()).toEqual([
      { accountId: "acc1", enabled: true, days: 7 },
    ]);
  });

  it("goes with the account", async () => {
    const repo = await make();
    await repo.recordLibraryAdd(add({ accountId: "acc2" }));
    await repo.setCleanupSetting("acc2", { enabled: true, days: 7 });
    await repo.deleteAccount("acc2");
    expect(await repo.listLibraryAdds("acc2")).toEqual([]);
    expect(await repo.listCleanupAccounts()).toEqual([]);
  });
});
