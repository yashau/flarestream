/**
 * /api/users with the Access sync on: every change to who may sign in rewrites the policy
 * before answering, the answer says how that went, and the status / "Sync now" routes.
 */
import { describe, expect, it } from "vite-plus/test";
import type { AccessSyncStatus, User, WithAccessSync } from "@shared/api.ts";
import { API_TOKEN, FakeAccessApi, SYNC_ENV } from "../auth/test-access-api.ts";
import { ADMIN, ALICE, BOB, world } from "./test-users.ts";

async function setup() {
  const api = new FakeAccessApi();
  const h = await world(SYNC_ENV, api.fetch);
  return { h, api };
}

describe("users API with the Access sync", () => {
  it("adds a new user's email to the policy before answering", async () => {
    const { h, api } = await setup();
    const res = await h.as(ADMIN, "/api/users", h.json("POST", { email: "carol@example.com" }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as User & WithAccessSync;
    expect(body.accessSync).toEqual({ ok: true, changed: true });
    expect(api.emails()).toEqual([ADMIN, ALICE, BOB, "carol@example.com"]);
  });

  it("removes a disabled user and puts them back when enabled", async () => {
    const { h, api } = await setup();
    const patch = (body: unknown) => h.as(ADMIN, "/api/users/u-a", h.json("PATCH", body));
    const off = (await (await patch({ disabled: true })).json()) as User & WithAccessSync;
    expect(off.accessSync).toEqual({ ok: true, changed: true });
    expect(api.emails()).toEqual([ADMIN, BOB]);
    const on = (await (await patch({ disabled: false })).json()) as User & WithAccessSync;
    expect(on.accessSync.ok).toBe(true);
    expect(api.emails()).toEqual([ADMIN, ALICE, BOB]);
    // a nickname changes nobody's access: no Cloudflare call
    api.calls = [];
    const nick = (await (await patch({ nickname: "Ali" })).json()) as User & WithAccessSync;
    expect(nick.accessSync).toEqual({ ok: true, skipped: true });
    expect(api.calls).toEqual([]);
  });

  it("removes a deleted user", async () => {
    const { h, api } = await setup();
    const res = await h.as(ADMIN, "/api/users/u-b", { method: "DELETE" });
    expect(await res.json()).toEqual({ ok: true, accessSync: { ok: true, changed: true } });
    expect(api.emails()).toEqual([ADMIN, ALICE]);
  });

  it("reports a failed sync in the answer; the change itself stands", async () => {
    const { h, api } = await setup();
    api.failWith = { status: 403, message: "Authentication error" };
    const res = await h.as(ADMIN, "/api/users/u-b", { method: "DELETE" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: true } & WithAccessSync;
    expect(body.accessSync.ok).toBe(false);
    expect(body.accessSync.error).toContain("HTTP 403");
    expect(JSON.stringify(body)).not.toContain(API_TOKEN);
    expect(h.repo.users.has("u-b")).toBe(false);
    // the status shows it until a sync succeeds
    const st = (await (await h.as(ADMIN, "/api/users/access-sync")).json()) as AccessSyncStatus;
    expect(st.lastError).toContain("HTTP 403");
    expect(st.lastSyncAt).toBeNull();
  });

  it("GET status and POST sync now", async () => {
    const { h, api } = await setup();
    const get = async () =>
      (await (await h.as(ADMIN, "/api/users/access-sync")).json()) as AccessSyncStatus;
    expect(await get()).toEqual({
      enabled: true,
      missing: [],
      lastSyncAt: null,
      lastError: null,
      emailsInPolicy: 1,
      expectedEmails: 3,
      inSync: false,
    });
    const now = await h.as(ADMIN, "/api/users/access-sync", { method: "POST" });
    expect(now.status).toBe(200);
    expect(await now.json()).toEqual({
      enabled: true,
      missing: [],
      lastSyncAt: "2026-12-10T12:00:00.000Z",
      lastError: null,
      emailsInPolicy: 3,
      expectedEmails: 3,
      inSync: true,
    });
    expect(api.puts()).toHaveLength(1);
    // admins only
    expect((await h.as(ALICE, "/api/users/access-sync")).status).toBe(403);
    expect((await h.as(ALICE, "/api/users/access-sync", { method: "POST" })).status).toBe(403);
  });

  it("status says the sync is off when it is not configured", async () => {
    const h = await world();
    const st = (await (await h.as(ADMIN, "/api/users/access-sync")).json()) as AccessSyncStatus;
    expect(st).toEqual({
      enabled: false,
      missing: ["CF_ACCESS_API_TOKEN", "CF_ACCOUNT_ID", "ACCESS_POLICY_ID"],
      lastSyncAt: null,
      lastError: null,
      emailsInPolicy: null,
      expectedEmails: 3,
      inSync: null,
    });
    const res = await h.as(ADMIN, "/api/users", h.json("POST", { email: "carol@example.com" }));
    expect(((await res.json()) as WithAccessSync).accessSync).toEqual({ ok: true, skipped: true });
  });
});
