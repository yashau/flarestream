import { describe, expect, it, vi } from "vite-plus/test";
import type { CleanupPreview, CleanupRunResult } from "@shared/library-cleanup.ts";
import type { AccountTorrent, LibraryAdmin } from "../debrid/library-admin.ts";
import {
  API_KEY,
  HASH_A,
  HASH_B,
  harness,
  seedAccount,
  seedAddon,
  T0,
  TEST_ORIGIN,
} from "./test-fakes.ts";

const DAY = 86_400_000;
const at = (ms: number) => new Date(ms).toISOString();

function withAdmin(held: AccountTorrent[]) {
  const removed: string[] = [];
  const admin: LibraryAdmin = {
    list: async () => held.filter((t) => !removed.includes(t.id)),
    remove: async (id) => {
      removed.push(id);
    },
  };
  const factory = vi.fn((_p: string, _k: string) => admin);
  const h = harness({ deps: { libraryAdmin: factory } });
  return { h, removed, factory };
}

describe("library clean-up admin API", () => {
  it("settings: off by default, saved per account, 404 for unknown accounts", async () => {
    const { h } = withAdmin([]);
    await seedAccount(h.repo);
    expect(await (await h.call("/api/accounts/acc1/cleanup/settings")).json()).toEqual({
      enabled: false,
      days: 14,
    });
    const put = await h.call(
      "/api/accounts/acc1/cleanup/settings",
      h.json("PUT", { enabled: true, days: 7 }),
    );
    expect(put.status).toBe(200);
    expect(await h.repo.getCleanupSetting("acc1")).toEqual({ enabled: true, days: 7 });
    const bad = await h.call(
      "/api/accounts/acc1/cleanup/settings",
      h.json("PUT", { enabled: true, days: 0 }),
    );
    expect(bad.status).toBe(400);
    expect((await h.call("/api/accounts/nope/cleanup/settings")).status).toBe(404);
  });

  it("previews (dry run) only what FlareStream added, then removes exactly the confirmed ids", async () => {
    const { h, removed, factory } = withAdmin([
      { id: "1", hash: HASH_A, name: "ours", finished: true },
      { id: "2", hash: HASH_B, name: "owner's", finished: true },
    ]);
    await seedAccount(h.repo);
    await h.repo.recordLibraryAdd({
      accountId: "acc1",
      itemId: "1",
      hash: HASH_A,
      title: "Show.S01E02",
      addedAt: at(T0 - 30 * DAY),
      playedAt: at(T0 - 20 * DAY),
    });
    const preview = (await (
      await h.call("/api/accounts/acc1/cleanup?mode=unwatched")
    ).json()) as CleanupPreview;
    expect(preview.entries.map((e) => [e.itemId, e.name])).toEqual([["1", "ours"]]);
    expect(removed).toEqual([]);
    expect(factory).toHaveBeenCalledWith("torbox", API_KEY);

    const run = await h.call(
      "/api/accounts/acc1/cleanup",
      h.json("POST", { mode: "unwatched", itemIds: ["1", "2"] }),
    );
    const out = (await run.json()) as CleanupRunResult;
    expect(out.removed.map((e) => e.itemId)).toEqual(["1"]);
    expect(removed).toEqual(["1"]);
    expect(await h.repo.listLibraryAdds("acc1")).toEqual([]);
  });

  it("rejects unknown modes and empty confirmations", async () => {
    const { h } = withAdmin([]);
    await seedAccount(h.repo);
    expect((await h.call("/api/accounts/acc1/cleanup?mode=everything")).status).toBe(400);
    const empty = await h.call(
      "/api/accounts/acc1/cleanup",
      h.json("POST", { mode: "all-added", itemIds: [] }),
    );
    expect(empty.status).toBe(400);
    expect((await h.call("/api/accounts/nope/cleanup?mode=stale")).status).toBe(404);
  });
});

describe("play records what FlareStream added", () => {
  const playPath = (token: string) => `/u/${token}/play/${HASH_A}/Show.S01E02.1080p?s=1&e=2`;

  it("records a torrent the play added, and marks plays of known hashes as watched", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    h.integ.resolve.mockResolvedValueOnce({
      status: "ok",
      url: "https://cdn.debrid.example/a.mkv",
      filename: "a.mkv",
      added: "77",
    });
    await h.call(playPath(addon.token), {}, TEST_ORIGIN);
    expect(await h.repo.listLibraryAdds("acc1")).toEqual([
      {
        accountId: "acc1",
        itemId: "77",
        hash: HASH_A,
        title: "Show.S01E02.1080p",
        addedAt: at(T0),
        playedAt: at(T0),
      },
    ]);
    // a later play (outside the coalescing window) of the same hash, already in the account
    h.setNow(T0 + DAY);
    await h.call(playPath(addon.token), {}, TEST_ORIGIN);
    expect((await h.repo.listLibraryAdds("acc1"))[0]?.playedAt).toBe(at(T0 + DAY));
  });

  it("records nothing for torrents the account already had", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await h.call(playPath(addon.token), {}, TEST_ORIGIN);
    expect(await h.repo.listLibraryAdds("acc1")).toEqual([]);
  });
});
