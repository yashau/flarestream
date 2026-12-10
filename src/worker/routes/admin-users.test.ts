/**
 * /api/users: create (with a starting template), edit (nickname, role, disabled, grants),
 * delete (cascade), and the guards that keep an enabled admin around.
 */
import { describe, expect, it } from "vite-plus/test";
import type { User } from "@shared/api.ts";
import { BOOTSTRAP_USER_ID } from "../db/user-store.ts";
import { ADMIN, ALICE, BOB, must, SERVICE, seedUser, world, type Who } from "./test-users.ts";

describe("users API", () => {
  it("lists users with their grants and what they own", async () => {
    const h = await world();
    const users = (await (await h.as(ADMIN, "/api/users")).json()) as User[];
    // seedAddon adds the shared default account "acc1" for the admin
    expect(users.map((u) => [u.id, u.email, u.role, u.counts])).toEqual([
      [BOOTSTRAP_USER_ID, ADMIN, "admin", { addons: 0, templates: 1, accounts: 2 }],
      ["u-a", ALICE, "user", { addons: 1, templates: 1, accounts: 1 }],
      ["u-b", BOB, "user", { addons: 1, templates: 1, accounts: 1 }],
    ]);
  });

  it("creates a user with a copy of the default template, and refuses a taken email", async () => {
    const h = await world();
    // no template marked default: the oldest admin template is copied
    const res = await h.as(
      ADMIN,
      "/api/users",
      h.json("POST", { email: " Carol@Example.com ", nickname: "Carol" }),
    );
    expect(res.status).toBe(201);
    const carol = (await res.json()) as User;
    expect(carol).toMatchObject({
      email: "carol@example.com",
      nickname: "Carol",
      role: "user",
      disabled: false,
      grants: [],
      counts: { addons: 0, templates: 1, accounts: 0 },
    });
    const copies = [...h.repo.templates.values()].filter((t) => t.ownerUserId === carol.id);
    expect(copies.map((t) => [t.name, t.isDefault])).toEqual([["t-admin", false]]);
    // the new person signs in at once and sees their template
    expect((await h.as("carol@example.com", "/api/templates")).status).toBe(200);

    const dup = await h.as(ADMIN, "/api/users", h.json("POST", { email: "CAROL@example.com" }));
    expect(dup.status).toBe(409);
    const bad = await h.as(ADMIN, "/api/users", h.json("POST", { email: "not-an-email" }));
    expect(bad.status).toBe(400);
  });

  it("copies the template an admin marked default", async () => {
    const h = await world();
    const at = "2026-12-10T12:00:00.000Z";
    await h.repo.insertTemplate({
      ...must(h.repo.templates.get("t-admin")),
      id: "t-admin-2",
      name: "Starter",
      createdAt: at,
    });
    const tpl = h.repo.templates.get("t-admin-2");
    const put = await h.as(
      ADMIN,
      "/api/templates/t-admin-2",
      h.json("PUT", { name: "Starter", description: "", filters: tpl?.filters, isDefault: true }),
    );
    expect(put.status).toBe(200);
    // only an admin's template can be the default
    const onBobs = await h.as(
      ADMIN,
      "/api/templates/t-b",
      h.json("PUT", { name: "t-b", description: "", filters: tpl?.filters, isDefault: true }),
    );
    expect(onBobs.status).toBe(400);
    const carol = (await (
      await h.as(ADMIN, "/api/users", h.json("POST", { email: "carol@example.com" }))
    ).json()) as User;
    const copies = [...h.repo.templates.values()].filter((t) => t.ownerUserId === carol.id);
    expect(copies.map((t) => t.name)).toEqual(["Starter"]);
  });

  it("edits nickname, role and disabled; refuses yourself and the last admin", async () => {
    const h = await world();
    const patch = (who: Who, id: string, body: unknown) =>
      h.as(who, `/api/users/${id}`, h.json("PATCH", body));
    const res = await patch(ADMIN, "u-a", { nickname: "Ali", role: "admin" });
    expect(((await res.json()) as User).nickname).toBe("Ali");
    expect(h.repo.users.get("u-a")?.role).toBe("admin");
    // yourself: refused even though another admin exists
    expect((await patch(ADMIN, BOOTSTRAP_USER_ID, { disabled: true })).status).toBe(409);
    // nobody may step the root (bootstrap) admin down (users-root.test.ts); with it stepped
    // down by hand (as an old database could be), Alice is the last admin
    expect((await patch("alice@example.com", BOOTSTRAP_USER_ID, { role: "user" })).status).toBe(
      409,
    );
    const boot = must(h.repo.users.get(BOOTSTRAP_USER_ID));
    h.repo.users.set(BOOTSTRAP_USER_ID, { ...boot, role: "user" });
    expect((await patch(SERVICE, "u-a", { role: "user" })).status).toBe(409);
    expect((await patch(SERVICE, "u-a", { disabled: true })).status).toBe(409);
    expect(h.repo.users.get("u-a")).toMatchObject({ role: "admin", disabled: false });
    expect((await patch(SERVICE, "u-zz", { nickname: "x" })).status).toBe(404);
  });

  it("answers 409 when two admins step each other down at once", async () => {
    const h = await world();
    h.repo.users.set("u-a", { ...must(h.repo.users.get("u-a")), role: "admin" });
    // the other request lands between this one's check and its write
    h.repo.countActiveAdmins = async () => {
      const boot = must(h.repo.users.get(BOOTSTRAP_USER_ID));
      h.repo.users.set(BOOTSTRAP_USER_ID, { ...boot, role: "user" });
      return 2;
    };
    const res = await h.as(ADMIN, "/api/users/u-a", h.json("PATCH", { disabled: true }));
    expect(res.status).toBe(409);
    expect(h.repo.users.get("u-a")).toMatchObject({ role: "admin", disabled: false });
    const boot = must(h.repo.users.get(BOOTSTRAP_USER_ID));
    h.repo.users.set(BOOTSTRAP_USER_ID, { ...boot, role: "admin" });
    const del = await h.as(ADMIN, "/api/users/u-a", { method: "DELETE" });
    expect(del.status).toBe(409);
    expect(h.repo.users.has("u-a")).toBe(true);
  });

  it("grants only admin-owned accounts", async () => {
    const h = await world();
    const grant = (ids: string[]) =>
      h.as(ADMIN, "/api/users/u-a", h.json("PATCH", { grants: ids }));
    expect((await grant(["acc-b"])).status).toBe(400);
    expect((await grant(["acc-a"])).status).toBe(400);
    expect((await grant(["nope"])).status).toBe(400);
    const ok = await grant(["acc-admin", "acc-admin"]);
    expect(((await ok.json()) as User).grants).toEqual(["acc-admin"]);
    expect((await grant([])).status).toBe(200);
    expect(await h.repo.listGrants()).toEqual([]);
  });

  it("deletes a user with everything they own; their install links stop working", async () => {
    const h = await world();
    await h.repo.setGrants("u-a", ["acc-admin"], "2026-12-10T12:00:00.000Z");
    await h.repo.insertEvent({ addonId: "addon-a", kind: "play", at: "2026-12-10T12:00:00.000Z" });
    const res = await h.as(ADMIN, "/api/users/u-a", { method: "DELETE" });
    // Access sync not configured here: nothing to sync (access-sync-routes.test.ts)
    expect(await res.json()).toEqual({ ok: true, accessSync: { ok: true, skipped: true } });
    expect(h.repo.users.has("u-a")).toBe(false);
    expect(h.repo.addons.has("addon-a")).toBe(false);
    expect(h.repo.templates.has("t-a")).toBe(false);
    expect(h.repo.accounts.has("acc-a")).toBe(false);
    expect(h.repo.events.filter((e) => e.addonId === "addon-a")).toEqual([]);
    expect(await h.repo.listGrants()).toEqual([]);
    // the admin's granted account and Bob's rows are untouched
    expect(h.repo.accounts.has("acc-admin")).toBe(true);
    expect(h.repo.addons.has("addon-b")).toBe(true);
    const manifest = await h.call(`/u/${h.addonA.token}/manifest.json`);
    expect(manifest.status).toBe(404);
    // and the person can no longer sign in
    expect((await h.as(ALICE, "/api/me")).status).toBe(403);
  });

  it("refuses deleting yourself, the last admin, and an admin whose granted account is in use", async () => {
    const h = await world();
    expect(
      (await h.as(ADMIN, `/api/users/${BOOTSTRAP_USER_ID}`, { method: "DELETE" })).status,
    ).toBe(409);
    // a service token acts as the bootstrap admin: that is "yourself" too
    expect(
      (await h.as(SERVICE, `/api/users/${BOOTSTRAP_USER_ID}`, { method: "DELETE" })).status,
    ).toBe(409);
    // a second admin owning an account Bob's addon uses through a grant
    await seedUser(h.repo, "u-c", "carol@example.com", "admin");
    // with another admin around, deleting yourself is still refused
    expect(
      (await h.as(ADMIN, `/api/users/${BOOTSTRAP_USER_ID}`, { method: "DELETE" })).status,
    ).toBe(409);
    expect(h.repo.users.has(BOOTSTRAP_USER_ID)).toBe(true);
    await h.repo.insertAccount({
      ...must(h.repo.accounts.get("acc-admin")),
      id: "acc-c",
      ownerUserId: "u-c",
    });
    await h.repo.setGrants("u-b", ["acc-c"], "2026-12-10T12:00:00.000Z");
    h.repo.addons.set("addon-b", { ...h.addonB, debridAccountId: "acc-c" });
    const inUse = await h.as(ADMIN, "/api/users/u-c", { method: "DELETE" });
    expect(inUse.status).toBe(409);
    expect(((await inUse.json()) as { error: string }).error).toContain("acc-c");
    expect(h.repo.users.has("u-c")).toBe(true);
    // the bootstrap admin is the root: not even another admin can delete it
    h.repo.addons.set("addon-b", { ...h.addonB, debridAccountId: "acc-b" });
    const byCarol = await h.as("carol@example.com", `/api/users/${BOOTSTRAP_USER_ID}`, {
      method: "DELETE",
    });
    expect(byCarol.status).toBe(409);
    expect(h.repo.users.has(BOOTSTRAP_USER_ID)).toBe(true);
  });

  it("refuses deleting the last enabled admin", async () => {
    const h = await world();
    await seedUser(h.repo, "u-c", "carol@example.com", "admin");
    // the root stepped down by hand (as an old database could be): Carol is the last admin
    const boot = must(h.repo.users.get(BOOTSTRAP_USER_ID));
    h.repo.users.set(BOOTSTRAP_USER_ID, { ...boot, role: "user" });
    expect(await h.repo.countActiveAdmins()).toBe(1);
    // nobody can remove her (a service token acts as her now: "yourself"; the root is no admin)
    expect((await h.as(SERVICE, "/api/users/u-c", { method: "DELETE" })).status).toBe(409);
    expect(h.repo.users.has("u-c")).toBe(true);
  });
});
