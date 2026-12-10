/**
 * The root admin's debrid accounts (root-accounts.ts): managed by the root only. Another admin
 * gets 409 root_protected for every change, test, clean-up or grant involving one; the root
 * keeps doing all of it; others still use one when it is granted to them.
 */
import { describe, expect, it } from "vite-plus/test";
import {
  ROOT_PROTECTED_CODE,
  type ApiError,
  type DebridAccount,
  type UsableAccount,
} from "@shared/api.ts";
import { BOOTSTRAP_USER_ID } from "../db/user-store.ts";
import { seedAccount } from "./test-fakes.ts";
import { ADMIN, seedUser, world, type Who } from "./test-users.ts";

const CAROL = "carol@example.com";
/** a root-owned account no addon uses (deletable) */
const SPARE = "acc-root-spare";

async function setup() {
  const h = await world();
  await seedUser(h.repo, "u-c", CAROL, "admin");
  await seedAccount(h.repo, { id: "acc-c", name: "acc-c", ownerUserId: "u-c" });
  await seedAccount(h.repo, { id: SPARE, name: SPARE, ownerUserId: BOOTSTRAP_USER_ID });
  const send = (who: Who, path: string, method: string, body?: unknown) =>
    h.as(who, path, body === undefined ? { method } : h.json(method, body));
  return { h, send };
}

async function expectLocked(res: Response, what: string) {
  expect(res.status).toBe(409);
  const body = (await res.json()) as ApiError;
  expect(body.code).toBe(ROOT_PROTECTED_CODE);
  expect(body.error).toBe(`only the root admin can ${what} the root admin's debrid accounts`);
}

describe("root-owned debrid accounts, another admin", () => {
  it("are flagged rootOwned in the account list", async () => {
    const { h } = await setup();
    const list = (await (await h.as(CAROL, "/api/accounts")).json()) as DebridAccount[];
    const flags = Object.fromEntries(list.map((a) => [a.id, a.rootOwned]));
    expect(flags).toMatchObject({
      "acc-admin": true,
      [SPARE]: true,
      "acc-a": false,
      "acc-c": false,
    });
  });

  it("cannot rename, re-limit or re-key one", async () => {
    const { h, send } = await setup();
    const before = h.repo.accounts.get("acc-admin");
    await expectLocked(
      await send(CAROL, "/api/accounts/acc-admin", "PATCH", { name: "x" }),
      "edit",
    );
    await expectLocked(
      await send(CAROL, "/api/accounts/acc-admin", "PATCH", { maxAddons: 3 }),
      "edit",
    );
    await expectLocked(
      await send(CAROL, "/api/accounts/acc-admin", "PATCH", { apiKey: "new-key-12345678" }),
      "edit",
    );
    expect(h.repo.accounts.get("acc-admin")).toEqual(before);
  });

  it("cannot test one", async () => {
    const { send } = await setup();
    await expectLocked(await send(CAROL, "/api/accounts/acc-admin/test", "POST"), "test");
  });

  it("cannot delete one", async () => {
    const { h, send } = await setup();
    await expectLocked(await send(CAROL, `/api/accounts/${SPARE}`, "DELETE"), "delete");
    expect(h.repo.accounts.has(SPARE)).toBe(true);
  });

  it("cannot add one for the root", async () => {
    const { h, send } = await setup();
    const body = {
      name: "sneaky",
      provider: "torbox",
      apiKey: "tb-key-123456789",
      ownerUserId: BOOTSTRAP_USER_ID,
    };
    await expectLocked(await send(CAROL, "/api/accounts", "POST", body), "add");
    expect([...h.repo.accounts.values()].some((a) => a.name === "sneaky")).toBe(false);
  });

  it("cannot read or change clean-up settings, preview or run a clean-up", async () => {
    const { send } = await setup();
    const base = "/api/accounts/acc-admin/cleanup";
    const what = "clean up";
    await expectLocked(await send(CAROL, `${base}/settings`, "GET"), what);
    await expectLocked(
      await send(CAROL, `${base}/settings`, "PUT", { enabled: true, mode: "unwatched", days: 30 }),
      what,
    );
    await expectLocked(await send(CAROL, `${base}?mode=unwatched`, "GET"), what);
    await expectLocked(
      await send(CAROL, base, "POST", { mode: "unwatched", itemIds: ["1"] }),
      what,
    );
  });

  it("cannot grant one to anyone", async () => {
    const { h, send } = await setup();
    const res = await send(CAROL, "/api/users/u-a", "PATCH", { grants: ["acc-admin"] });
    await expectLocked(res, "grant or revoke");
    expect(await h.repo.listGrants()).toEqual([]);
  });

  it("cannot revoke one, even while changing other grants", async () => {
    const { h, send } = await setup();
    await h.repo.setGrants("u-a", ["acc-admin"], "2026-12-10T12:00:00.000Z");
    await expectLocked(
      await send(CAROL, "/api/users/u-a", "PATCH", { grants: [] }),
      "grant or revoke",
    );
    await expectLocked(
      await send(CAROL, "/api/users/u-a", "PATCH", { grants: ["acc-c"] }),
      "grant or revoke",
    );
    expect((await h.repo.listGrants()).map((g) => g.accountId)).toEqual(["acc-admin"]);
  });

  it("still manages grants of accounts owned by anyone else, keeping root grants as they are", async () => {
    const { h, send } = await setup();
    await h.repo.setGrants("u-a", ["acc-admin"], "2026-12-10T12:00:00.000Z");
    const res = await send(CAROL, "/api/users/u-a", "PATCH", { grants: ["acc-admin", "acc-c"] });
    expect(res.status).toBe(200);
    expect((await h.repo.listGrants()).map((g) => g.accountId).sort()).toEqual([
      "acc-admin",
      "acc-c",
    ]);
  });

  it("may use one only once the root grants it", async () => {
    const { send } = await setup();
    const usable = async () =>
      ((await (await send(CAROL, "/api/accounts/usable", "GET")).json()) as UsableAccount[]).map(
        (a) => a.id,
      );
    expect(await usable()).not.toContain("acc-admin");
    expect((await send(ADMIN, "/api/users/u-c", "PATCH", { grants: ["acc-admin"] })).status).toBe(
      200,
    );
    expect(await usable()).toContain("acc-admin");
  });
});

describe("root-owned debrid accounts, the root", () => {
  it("edits, tests, cleans up, grants, revokes and deletes its own accounts", async () => {
    const { h, send } = await setup();
    expect((await send(ADMIN, "/api/accounts/acc-admin", "PATCH", { name: "Mine" })).status).toBe(
      200,
    );
    expect(h.repo.accounts.get("acc-admin")?.name).toBe("Mine");
    expect((await send(ADMIN, "/api/accounts/acc-admin/test", "POST")).status).toBe(200);
    const settings = await send(ADMIN, "/api/accounts/acc-admin/cleanup/settings", "GET");
    expect(settings.status).toBe(200);
    expect((await send(ADMIN, "/api/users/u-a", "PATCH", { grants: ["acc-admin"] })).status).toBe(
      200,
    );
    expect((await send(ADMIN, "/api/users/u-a", "PATCH", { grants: [] })).status).toBe(200);
    expect(await h.repo.listGrants()).toEqual([]);
    expect((await send(ADMIN, `/api/accounts/${SPARE}`, "DELETE")).status).toBe(200);
    expect(h.repo.accounts.has(SPARE)).toBe(false);
  });

  it("another admin still manages their own accounts", async () => {
    const { h, send } = await setup();
    expect((await send(CAROL, "/api/accounts/acc-c", "PATCH", { name: "Carol's" })).status).toBe(
      200,
    );
    expect(h.repo.accounts.get("acc-c")?.name).toBe("Carol's");
  });
});
