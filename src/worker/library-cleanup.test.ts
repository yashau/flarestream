import { describe, expect, it, vi } from "vite-plus/test";
import { MemoryRepo } from "./db/memory-repo.ts";
import type { AccountTorrent, LibraryAdmin } from "./debrid/library-admin.ts";
import { planCleanup, runAutoCleanup, runCleanup, type CleanupInput } from "./library-cleanup.ts";

const NOW = Date.parse("2026-12-20T00:00:00.000Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
const h = (c: string) => c.repeat(40);

function fakeAdmin(held: AccountTorrent[]) {
  const removed: string[] = [];
  const list = vi.fn(async () => held.filter((t) => !removed.includes(t.id)));
  const remove = vi.fn(async (id: string) => {
    removed.push(id);
  });
  const admin: LibraryAdmin = { list, remove };
  return { admin, removed, list, remove };
}

const torrent = (id: string, hash: string, finished = true): AccountTorrent => ({
  id,
  hash,
  name: `name-${id}`,
  finished,
});

/** acc1 holds: 1 (ours, old), 2 (ours, played recently), 3 (owner's), 4 (ours, unfinished, 2 days) */
async function setup() {
  const repo = new MemoryRepo();
  const rec = (itemId: string, hash: string, addedDays: number, playedDays: number) =>
    repo.recordLibraryAdd({
      accountId: "acc1",
      itemId,
      hash,
      title: `title-${itemId}`,
      addedAt: ago(addedDays),
      playedAt: ago(playedDays),
    });
  await rec("1", h("a"), 30, 20);
  await rec("2", h("b"), 30, 2);
  await rec("4", h("d"), 2, 2);
  // recorded but the account no longer holds it / the id now holds another torrent
  await rec("5", h("e"), 30, 30);
  await rec("6", h("f"), 30, 30);
  const fake = fakeAdmin([
    torrent("1", h("a")),
    torrent("2", h("b")),
    torrent("3", h("c")),
    torrent("4", h("d"), false),
    torrent("6", h("9")),
  ]);
  const input = (mode: CleanupInput["mode"]): CleanupInput => ({
    repo,
    accountId: "acc1",
    admin: fake.admin,
    mode,
    days: 14,
    nowMs: NOW,
  });
  return { repo, ...fake, input };
}

const ids = (p: { entries: { itemId: string }[] }) => p.entries.map((e) => e.itemId);

describe("library clean-up plan", () => {
  it("unwatched: only our torrents not played for N days", async () => {
    const { input } = await setup();
    const plan = await planCleanup(input("unwatched"));
    expect(ids(plan)).toEqual(["1"]);
    expect(plan.entries[0]).toMatchObject({ name: "name-1", title: "title-1", finished: true });
    expect(plan.gone.sort()).toEqual(["5", "6"]);
  });

  it("all-added: everything we added that the account still holds, never the owner's", async () => {
    const { input } = await setup();
    expect(ids(await planCleanup(input("all-added")))).toEqual(["1", "2", "4"]);
  });

  it("stale: our unfinished downloads older than the stale window", async () => {
    const { input, repo } = await setup();
    expect(ids(await planCleanup(input("stale")))).toEqual(["4"]);
    // a fresh unfinished one is not stale yet
    await repo.recordLibraryAdd({
      accountId: "acc1",
      itemId: "4",
      hash: h("d"),
      title: null,
      addedAt: ago(2),
      playedAt: ago(0),
    });
    const fresh = await planCleanup({ ...input("stale"), nowMs: NOW - 2 * DAY + 3_600_000 });
    expect(ids(fresh)).toEqual([]);
  });

  it("an account with nothing recorded is not even listed", async () => {
    const { admin, list } = fakeAdmin([torrent("3", h("c"))]);
    const plan = await planCleanup({
      repo: new MemoryRepo(),
      accountId: "acc1",
      admin,
      mode: "all-added",
      days: 14,
      nowMs: NOW,
    });
    expect(plan).toEqual({ entries: [], gone: [] });
    expect(list).not.toHaveBeenCalled();
  });
});

describe("library clean-up run", () => {
  it("removes the confirmed eligible ids only, and forgets removed and gone records", async () => {
    const { input, removed, repo } = await setup();
    const out = await runCleanup(input("all-added"), new Set(["1", "3", "4"]));
    expect(removed).toEqual(["1", "4"]);
    expect(out.removed.map((e) => e.itemId)).toEqual(["1", "4"]);
    expect((await repo.listLibraryAdds("acc1")).map((r) => r.itemId)).toEqual(["2"]);
  });

  it("reports a failed removal and keeps its record", async () => {
    const { input, remove, repo } = await setup();
    remove.mockRejectedValueOnce(new Error("TorBox error: nope"));
    const out = await runCleanup(input("unwatched"));
    expect(out).toMatchObject({
      removed: [],
      failed: [{ itemId: "1", error: "TorBox error: nope" }],
    });
    expect((await repo.listLibraryAdds("acc1")).map((r) => r.itemId)).toContain("1");
  });

  it("the daily run cleans only accounts that switched it on, with their own days", async () => {
    const { repo, admin, removed } = await setup();
    await repo.setCleanupSetting("acc1", { enabled: true, days: 1 });
    await repo.setCleanupSetting("acc2", { enabled: false, days: 1 });
    const open = vi.fn(async () => admin);
    expect(await runAutoCleanup(repo, NOW, open)).toBe(3);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith("acc1");
    expect(removed.sort()).toEqual(["1", "2", "4"]);
  });
});
