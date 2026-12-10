/**
 * Migration 0016 (users) and the D1 user store on the real SQL: the backfill to the bootstrap
 * admin, its one-time claim, owner integrity, the last-admin guard, grants and the cascade.
 */
import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { D1Repo } from "./d1-repo.ts";
import type { AccountRecord, AddonRecord } from "./repo.ts";
import { adapter, applyUsersMigration, freshDb, type NodeDb } from "./sqlite-test.ts";
import { BOOTSTRAP_USER_ID, type UserRecord } from "./user-store.ts";

const T0 = "2026-12-01T10:00:00.000Z";

/** a database as it was before 0016, with one row of each owned kind */
function legacyDb(): NodeDb {
  const db = freshDb("0016");
  db.exec(`INSERT INTO debrid_accounts (id, name, provider, api_key_enc, key_hint, created_at)
    VALUES ('acc', 'TB', 'torbox', 'e', 'h', '${T0}')`);
  db.exec(`INSERT INTO templates (id, name, filters, created_at, updated_at)
    VALUES ('t', 'T', '{}', '${T0}', '${T0}')`);
  db.exec(`INSERT INTO addons (id, token, name, recipient, debrid_account_id, filters, created_at, updated_at)
    VALUES ('ad', 'tok', 'A', 'R', 'acc', '{}', '${T0}', '${T0}')`);
  return db;
}

const user = (id: string, email: string | null, over: Partial<UserRecord> = {}): UserRecord => ({
  id,
  email,
  nickname: "",
  role: "user",
  disabled: false,
  createdAt: T0,
  updatedAt: T0,
  ...over,
});
const account = (id: string, ownerUserId: string): AccountRecord => ({
  id,
  name: id,
  provider: "torbox",
  apiKeyEnc: "enc",
  keyHint: "abcd",
  createdAt: T0,
  maxAddons: 5,
  ownerUserId,
});
const addon = (id: string, accountId: string, ownerUserId: string): AddonRecord => ({
  id,
  token: `tok-${id}`,
  name: "FlareStream",
  recipient: "R",
  note: "",
  enabled: true,
  debridAccountId: accountId,
  templateId: null,
  filters: DEFAULT_FILTERS,
  createdAt: T0,
  updatedAt: T0,
  lastSeenAt: null,
  ownerUserId,
});

describe("migration 0016_users.sql", () => {
  it("gives every existing row to an unclaimed bootstrap admin", async () => {
    const db = legacyDb();
    applyUsersMigration(db);
    const repo = new D1Repo(adapter(db));
    expect(await repo.getUser(BOOTSTRAP_USER_ID)).toMatchObject({
      email: null,
      role: "admin",
      disabled: false,
    });
    expect((await repo.getAddon("ad"))?.ownerUserId).toBe(BOOTSTRAP_USER_ID);
    expect((await repo.getTemplate("t"))?.ownerUserId).toBe(BOOTSTRAP_USER_ID);
    expect((await repo.getAccount("acc"))?.ownerUserId).toBe(BOOTSTRAP_USER_ID);
    expect((await repo.getTemplate("t"))?.isDefault).toBe(false);
    expect((await repo.getUsableAccount(BOOTSTRAP_USER_ID, "acc"))?.id).toBe("acc");
  });

  it("keeps owners pointing at real users", async () => {
    const repo = new D1Repo(adapter(freshDb()));
    await expect(repo.insertAccount(account("a1", "ghost"))).rejects.toThrow(/owner_user_id/);
    await repo.insertAccount(account("a1", BOOTSTRAP_USER_ID));
    await expect(repo.insertAddon(addon("d1", "a1", "ghost"))).rejects.toThrow(/owner_user_id/);
    // a user is deleted only together with what they own
    const db = freshDb();
    db.exec(`INSERT INTO users (id, email, role, created_at, updated_at)
      VALUES ('u1', 'u1@example.com', 'user', '${T0}', '${T0}')`);
    db.exec(`INSERT INTO templates (id, name, filters, created_at, updated_at, owner_user_id)
      VALUES ('t', 'T', '{}', '${T0}', '${T0}', 'u1')`);
    expect(() => db.exec("DELETE FROM users WHERE id = 'u1'")).toThrow(/still owns/);
  });
});

describe("D1 user store", () => {
  it("matches emails case-insensitively and keeps them unique", async () => {
    const repo = new D1Repo(adapter(freshDb()));
    await repo.insertUser(user("u1", " Alice@Example.COM "));
    expect((await repo.getUserByEmail("alice@example.com"))?.id).toBe("u1");
    expect((await repo.getUserByEmail("ALICE@example.com "))?.email).toBe("alice@example.com");
    await expect(repo.insertUser(user("u2", "ALICE@example.com"))).rejects.toThrow(/UNIQUE/);
  });

  it("lets the bootstrap row be claimed once", async () => {
    const repo = new D1Repo(adapter(freshDb()));
    expect(await repo.claimBootstrap("first@example.com", T0, "first-sign-in")).toBe(true);
    expect(await repo.claimBootstrap("second@example.com", T0, "first-sign-in")).toBe(false);
    expect(await repo.claimBootstrap("second@example.com", T0, "configured")).toBe(false);
    expect((await repo.getUser(BOOTSTRAP_USER_ID))?.email).toBe("first@example.com");
  });

  it("first-sign-in claims nothing once an admin has an email; configured still does", async () => {
    const repo = new D1Repo(adapter(freshDb()));
    await repo.insertUser(user("u1", "admin@example.com", { role: "admin" }));
    expect(await repo.claimBootstrap("random@example.net", T0, "first-sign-in")).toBe(false);
    expect(await repo.claimBootstrap("Owner@Example.com", T0, "configured")).toBe(true);
    expect((await repo.getUserByEmail("owner@example.com"))?.id).toBe(BOOTSTRAP_USER_ID);
  });

  it("never leaves the database without an enabled admin", async () => {
    const repo = new D1Repo(adapter(freshDb()));
    const boot = await repo.getUser(BOOTSTRAP_USER_ID);
    if (!boot) throw new Error("no bootstrap row");
    await expect(repo.updateUser({ ...boot, role: "user" })).rejects.toThrow(/last admin/);
    await expect(repo.updateUser({ ...boot, disabled: true })).rejects.toThrow(/last admin/);
    expect(await repo.updateUser({ ...boot, nickname: "Me" })).toBe(true);
    await repo.insertUser(user("u1", "two@example.com", { role: "admin" }));
    expect(await repo.updateUser({ ...boot, role: "user" })).toBe(true);
    expect(await repo.countActiveAdmins()).toBe(1);
    const res = repo.deleteUserCascade("u1");
    await expect(res).rejects.toThrow(/last admin/);
    expect(await repo.getUser("u1")).not.toBeNull();
  });

  it("resolves usable accounts: own, granted, revoked, disabled owner", async () => {
    const repo = new D1Repo(adapter(freshDb()));
    await repo.insertUser(user("u1", "u1@example.com"));
    await repo.insertAccount(account("mine", "u1"));
    await repo.insertAccount(account("admins", BOOTSTRAP_USER_ID));
    expect((await repo.getUsableAccount("u1", "mine"))?.id).toBe("mine");
    expect(await repo.getUsableAccount("u1", "admins")).toBeNull();
    // the root admin may use every account, without a grant
    expect((await repo.getUsableAccount(BOOTSTRAP_USER_ID, "mine"))?.id).toBe("mine");
    await repo.setGrants("u1", ["admins"], T0);
    expect((await repo.getUsableAccount("u1", "admins"))?.id).toBe("admins");
    expect(await repo.listGrants()).toEqual([{ userId: "u1", accountId: "admins" }]);
    await repo.setGrants("u1", [], T0);
    expect(await repo.getUsableAccount("u1", "admins")).toBeNull();
    const u1 = await repo.getUser("u1");
    if (!u1) throw new Error("no u1");
    await repo.updateUser({ ...u1, disabled: true });
    expect(await repo.getUsableAccount("u1", "mine")).toBeNull();
    // deleting a granted account drops its grants
    await repo.setGrants("u1", ["admins"], T0);
    await repo.deleteAccount("admins");
    expect(await repo.listGrants()).toEqual([]);
  });

  it("marks one default template", async () => {
    const repo = new D1Repo(adapter(freshDb()));
    for (const id of ["t1", "t2"]) {
      await repo.insertTemplate({
        id,
        name: id,
        description: "",
        filters: DEFAULT_FILTERS,
        createdAt: T0,
        updatedAt: T0,
        ownerUserId: BOOTSTRAP_USER_ID,
        isDefault: false,
      });
    }
    await repo.setDefaultTemplate("t1");
    await repo.setDefaultTemplate("t2");
    expect((await repo.listTemplates()).map((t) => [t.id, t.isDefault])).toEqual([
      ["t1", false],
      ["t2", true],
    ]);
    await repo.setDefaultTemplate(null);
    expect((await repo.listTemplates()).some((t) => t.isDefault)).toBe(false);
  });

  it("deletes a user with everything they own, in one go", async () => {
    const db = freshDb();
    const repo = new D1Repo(adapter(db));
    await repo.insertUser(user("u1", "u1@example.com"));
    await repo.insertAccount(account("mine", "u1"));
    await repo.insertAccount(account("admins", BOOTSTRAP_USER_ID));
    await repo.setGrants("u1", ["admins"], T0);
    await repo.insertAddon(addon("d1", "mine", "u1"));
    await repo.insertAddon(addon("d2", "admins", "u1"));
    await repo.insertAddon(addon("keep", "admins", BOOTSTRAP_USER_ID));
    await repo.insertEvent({ addonId: "d1", kind: "play", at: T0 });
    await repo.setPackPin("d2", "tt1", "a".repeat(40), T0);
    await repo.recordLibraryAdd({
      accountId: "mine",
      itemId: "1",
      hash: "b".repeat(40),
      title: null,
      addedAt: T0,
      playedAt: T0,
    });
    await repo.setCleanupSetting("mine", { enabled: true, days: 3 });
    db.exec(
      `INSERT INTO addon_devices (addon_id, ip, first_seen, last_seen) VALUES ('d1', '192.0.2.1', '${T0}', '${T0}')`,
    );
    expect(await repo.listUsers()).toContainEqual(
      expect.objectContaining({ id: "u1", counts: { addons: 2, templates: 0, accounts: 1 } }),
    );
    expect(await repo.deleteUserCascade("u1")).toEqual({ ok: true });
    const count = (table: string) =>
      (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    expect(await repo.getUser("u1")).toBeNull();
    expect((await repo.listAddons()).map((a) => a.id)).toEqual(["keep"]);
    expect((await repo.listAccounts()).map((a) => a.id)).toEqual(["admins"]);
    for (const t of [
      "events",
      "pack_pins",
      "addon_devices",
      "library_added",
      "library_cleanup",
      "user_debrid_grants",
    ]) {
      expect([t, count(t)]).toEqual([t, 0]);
    }
    expect(await repo.deleteUserCascade("u1")).toEqual({ ok: false, reason: "not-found" });
  });

  it("refuses to delete a user whose account carries someone else's addon", async () => {
    const repo = new D1Repo(adapter(freshDb()));
    await repo.insertUser(user("adm", "adm@example.com", { role: "admin" }));
    await repo.insertUser(user("u1", "u1@example.com"));
    await repo.insertAccount(account("shared", "adm"));
    await repo.setGrants("u1", ["shared"], T0);
    await repo.insertAddon(addon("d1", "shared", "u1"));
    expect(await repo.deleteUserCascade("adm")).toEqual({
      ok: false,
      reason: "accounts-in-use",
      accountIds: ["shared"],
    });
    expect(await repo.getUser("adm")).not.toBeNull();
  });
});
