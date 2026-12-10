/**
 * Who gets into /api: the Access email must have an enabled users row; the bootstrap admin is
 * claimed once; service tokens act as an admin.
 */
import { describe, expect, it } from "vite-plus/test";
import { NO_ACCESS_CODE, NO_ACCESS_ERROR, type Me } from "@shared/api.ts";
import { BOOTSTRAP_USER_ID } from "../db/user-store.ts";
import { seedUser, usersHarness } from "../routes/test-users.ts";

const OWNER = "owner@example.com";
const STRANGER = "stranger@example.net";

async function me(res: Response): Promise<Me> {
  expect(res.status).toBe(200);
  return (await res.json()) as Me;
}

describe("bootstrap claim, BOOTSTRAP_ADMIN_EMAIL unset", () => {
  it("the first person to sign in claims the bootstrap admin, nobody after", async () => {
    const h = usersHarness();
    expect(await me(await h.as("Owner@Example.com", "/api/me"))).toEqual({
      id: BOOTSTRAP_USER_ID,
      email: OWNER,
      nickname: "Owner",
      role: "admin",
      via: "user",
    });
    expect(h.repo.users.get(BOOTSTRAP_USER_ID)?.email).toBe(OWNER);
    // a second, unknown person gets the no-access answer
    const res = await h.as(STRANGER, "/api/me");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: NO_ACCESS_ERROR,
      code: NO_ACCESS_CODE,
      email: STRANGER,
    });
    expect(h.repo.users.get(BOOTSTRAP_USER_ID)?.email).toBe(OWNER);
  });

  it("is not claimable once any admin has an email", async () => {
    const h = usersHarness();
    await seedUser(h.repo, "u-admin", "admin2@example.com", "admin");
    expect((await h.as(STRANGER, "/api/me")).status).toBe(403);
    expect(h.repo.users.get(BOOTSTRAP_USER_ID)?.email).toBeNull();
  });
});

describe("bootstrap claim, BOOTSTRAP_ADMIN_EMAIL set", () => {
  it("only the configured email claims it (case-insensitive)", async () => {
    const h = usersHarness({ BOOTSTRAP_ADMIN_EMAIL: " OWNER@example.com " });
    // a random one-time-PIN sign-in first: refused, and the row stays unclaimed
    expect((await h.as(STRANGER, "/api/me")).status).toBe(403);
    expect(h.repo.users.get(BOOTSTRAP_USER_ID)?.email).toBeNull();
    expect((await me(await h.as("owner@EXAMPLE.com", "/api/me"))).id).toBe(BOOTSTRAP_USER_ID);
  });

  it("still lets the configured email claim when another admin already has an email", async () => {
    const h = usersHarness({ BOOTSTRAP_ADMIN_EMAIL: OWNER });
    await seedUser(h.repo, "u-admin", "admin2@example.com", "admin");
    expect((await me(await h.as(OWNER, "/api/me"))).id).toBe(BOOTSTRAP_USER_ID);
  });
});

describe("identity -> user", () => {
  it("matches the email claim case-insensitively, never anything else", async () => {
    const h = usersHarness();
    await seedUser(h.repo, "u-alice", "alice@example.com");
    await h.repo.claimBootstrap(OWNER, "2026-12-10T00:00:00.000Z", "configured");
    expect(await me(await h.as(" ALICE@example.com", "/api/me"))).toMatchObject({
      id: "u-alice",
      role: "user",
      via: "user",
    });
    // same local part, other domain: a different person
    expect((await h.as("alice@example.org", "/api/me")).status).toBe(403);
  });

  it("refuses a disabled user with the same no-access answer", async () => {
    const h = usersHarness();
    await seedUser(h.repo, "u-bob", "bob@example.com", "user", { disabled: true });
    const res = await h.as("bob@example.com", "/api/me");
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: NO_ACCESS_CODE });
  });

  it("lets an Access service token in as the oldest enabled admin", async () => {
    const h = usersHarness();
    expect(await me(await h.as({ service: "client-id.access" }, "/api/me"))).toEqual({
      id: BOOTSTRAP_USER_ID,
      email: null,
      nickname: "Owner",
      role: "admin",
      via: "service",
    });
    // and a service token never claims the bootstrap row
    expect(h.repo.users.get(BOOTSTRAP_USER_ID)?.email).toBeNull();
  });

  it("refuses a token with neither an email nor a service name", async () => {
    const h = usersHarness();
    const res = await h.as("", "/api/me");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: NO_ACCESS_ERROR, code: NO_ACCESS_CODE });
  });

  it("local development without Access acts as the admin", async () => {
    const h = usersHarness({ ACCESS_TEAM_DOMAIN: "" });
    expect(await me(await h.call("/api/me"))).toMatchObject({
      id: BOOTSTRAP_USER_ID,
      role: "admin",
      via: "dev",
    });
  });

  it("lets a person change their own nickname", async () => {
    const h = usersHarness();
    await seedUser(h.repo, "u-alice", "alice@example.com");
    const res = await h.as("alice@example.com", "/api/me", h.json("PATCH", { nickname: " Al " }));
    expect(await me(res)).toMatchObject({ id: "u-alice", nickname: "Al" });
    expect(h.repo.users.get("u-alice")?.nickname).toBe("Al");
    // nothing else about themselves
    await h.as("alice@example.com", "/api/me", h.json("PATCH", { nickname: "A", role: "admin" }));
    expect(h.repo.users.get("u-alice")?.role).toBe("user");
  });
});
