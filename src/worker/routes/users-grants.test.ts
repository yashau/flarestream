/**
 * Which debrid account an addon may use: its owner's own, or an admin's granted to the owner.
 * Enforced when an addon is created or moved, and again on every stream request (/u/*), so a
 * revoked grant or a disabled owner stops the addon at once.
 */
import { describe, expect, it } from "vite-plus/test";
import type { Addon, UsableAccount } from "@shared/api.ts";
import type { StremioStream } from "../core/types.ts";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { API_KEY, TEST_ORIGIN } from "./test-fakes.ts";
import { ADMIN, ALICE, BOB, world } from "./test-users.ts";

const NEW_ADDON = { recipient: "Alice", filters: DEFAULT_FILTERS };

async function streams(h: Awaited<ReturnType<typeof world>>, token: string) {
  const res = await h.call(`/u/${token}/stream/movie/tt0903747.json`, {}, TEST_ORIGIN);
  expect(res.status).toBe(200);
  return ((await res.json()) as { streams: StremioStream[] }).streams;
}
const playable = (list: StremioStream[]) => list.filter((s) => s.url?.includes("/play/"));

describe("creating and moving addons", () => {
  it("a user's addon goes only on their own or a granted account", async () => {
    const h = await world();
    const create = (body: unknown) => h.as(ALICE, "/api/addons", h.json("POST", body));
    expect((await create({ ...NEW_ADDON, debridAccountId: "acc-b" })).status).toBe(400);
    expect((await create({ ...NEW_ADDON, debridAccountId: "acc-admin" })).status).toBe(400);
    await h.as(ADMIN, "/api/users/u-a", h.json("PATCH", { grants: ["acc-admin"] }));
    const granted = await create({ ...NEW_ADDON, debridAccountId: "acc-admin" });
    expect(granted.status).toBe(201);
    expect((await granted.json()) as Addon).toMatchObject({
      ownerUserId: "u-a",
      accountUsable: true,
    });
    // moving an addon follows the same rule
    const move = (id: string, acc: string) =>
      h.as(ALICE, `/api/addons/${id}`, h.json("PATCH", { debridAccountId: acc }));
    expect((await move("addon-a", "acc-b")).status).toBe(400);
    expect((await move("addon-a", "acc-admin")).status).toBe(200);
  });

  it("a user's addon uses only their own (or a builtin) template", async () => {
    const h = await world();
    const create = (templateId: string) =>
      h.as(
        ALICE,
        "/api/addons",
        h.json("POST", { recipient: "A", debridAccountId: "acc-a", templateId }),
      );
    expect((await create("t-b")).status).toBe(400);
    expect((await create("t-admin")).status).toBe(400);
    expect((await create("t-a")).status).toBe(201);
    const withFilters = await h.as(
      ALICE,
      "/api/addons",
      h.json("POST", { ...NEW_ADDON, debridAccountId: "acc-a", templateId: "t-b" }),
    );
    expect(withFilters.status).toBe(400);
  });

  it("an admin creates an addon for a user on that user's accounts, from any template", async () => {
    const h = await world();
    const create = (body: object) =>
      h.as(ADMIN, "/api/addons", h.json("POST", { recipient: "Bob", ownerUserId: "u-b", ...body }));
    expect((await create({ debridAccountId: "acc-a" })).status).toBe(400);
    expect((await create({ debridAccountId: "acc-admin" })).status).toBe(400);
    const ok = await create({ debridAccountId: "acc-b", templateId: "t-a" });
    expect(ok.status).toBe(201);
    expect(((await ok.json()) as Addon).owner).toEqual({
      id: "u-b",
      email: BOB,
      nickname: "Bob",
    });
    // a new key given with the addon belongs to the addon's owner
    const fresh = await create({ newAccount: { provider: "torbox", apiKey: "tb-bob-new-key-01" } });
    const addon = (await fresh.json()) as Addon;
    expect(h.repo.accounts.get(addon.debridAccountId)?.ownerUserId).toBe("u-b");
  });

  it("lists the accounts a user can use, without anything secret", async () => {
    const h = await world();
    await h.as(ADMIN, "/api/users/u-a", h.json("PATCH", { grants: ["acc-admin"] }));
    const res = await h.as(ALICE, "/api/accounts/usable");
    const list = (await res.json()) as UsableAccount[];
    expect(list).toEqual([
      { id: "acc-admin", name: "acc-admin", provider: "torbox", access: "granted", full: false },
      { id: "acc-a", name: "acc-a", provider: "torbox", access: "own", full: false },
    ]);
    expect(JSON.stringify(list)).not.toMatch(/keyHint|apiKey|0001/);
    // the granted account is not listed, testable or editable for her
    const mine = await (await h.as(ALICE, "/api/accounts")).json();
    expect(JSON.stringify(mine)).not.toContain("acc-admin");
    expect((await h.as(ALICE, "/api/accounts/acc-admin/test", { method: "POST" })).status).toBe(
      404,
    );
    expect((await h.as(ALICE, "/api/accounts/usable?userId=u-b")).status).toBe(403);
    const forBob = (await (
      await h.as(ADMIN, "/api/accounts/usable?userId=u-b")
    ).json()) as UsableAccount[];
    expect(forBob.map((a) => a.id)).toEqual(["acc-b"]);
  });
});

describe("stream requests (/u/*)", () => {
  it("stop using an account as soon as its grant is revoked, and resume when granted", async () => {
    const h = await world();
    await h.as(ADMIN, "/api/users/u-a", h.json("PATCH", { grants: ["acc-admin"] }));
    h.repo.addons.set("addon-a", { ...h.addonA, debridAccountId: "acc-admin" });
    expect(playable(await streams(h, h.addonA.token)).length).toBeGreaterThan(0);
    expect(h.integ.debridKeys).toContain(API_KEY);

    await h.as(ADMIN, "/api/users/u-a", h.json("PATCH", { grants: [] }));
    h.integ.debridKeys.length = 0;
    const revoked = await streams(h, h.addonA.token);
    expect(playable(revoked)).toEqual([]);
    // the "no working debrid account" status row only
    expect(revoked).toHaveLength(1);
    expect(JSON.stringify(revoked)).toContain("No working debrid account");
    // the admin key was never used for the revoked addon
    expect(h.integ.debridKeys).toEqual([]);
    const listed = (await (await h.as(ADMIN, "/api/addons/addon-a")).json()) as Addon;
    expect(listed.accountUsable).toBe(false);
    // plays are refused the same way
    const play = await h.call(
      `/u/${h.addonA.token}/play/${"a".repeat(40)}/x?s=0&e=0&f=0`,
      {},
      TEST_ORIGIN,
    );
    expect(play.status).not.toBe(302);

    await h.as(ADMIN, "/api/users/u-a", h.json("PATCH", { grants: ["acc-admin"] }));
    expect(playable(await streams(h, h.addonA.token)).length).toBeGreaterThan(0);
  });

  it("stop for a disabled owner, on their own account too", async () => {
    const h = await world();
    expect(playable(await streams(h, h.addonB.token)).length).toBeGreaterThan(0);
    await h.as(ADMIN, "/api/users/u-b", h.json("PATCH", { disabled: true }));
    h.integ.debridKeys.length = 0;
    expect(playable(await streams(h, "tok_bob_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"))).toEqual(
      [],
    );
    expect(h.integ.debridKeys).toEqual([]);
  });
});
