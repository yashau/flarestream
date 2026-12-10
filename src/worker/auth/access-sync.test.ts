/**
 * Access sync (access-sync.ts) against a fake Cloudflare API: what the include list holds, when
 * it refuses, how failures are reported, and the daily cron reconcile.
 */
import { describe, expect, it, vi } from "vite-plus/test";
import { MemoryRepo } from "../db/memory-repo.ts";
import { BOOTSTRAP_USER_ID } from "../db/user-store.ts";
import type { AppEnv } from "../lib/env.ts";
import { makeEnv } from "../routes/test-fakes.ts";
import { must, seedUser } from "../routes/test-users.ts";
import { DAILY_CRON, IMPORT_CRON, runScheduled } from "../scheduled.ts";
import { accessSyncConfig, accessSyncStatus, syncAccessPolicy } from "./access-sync.ts";
import { API_TOKEN, FakeAccessApi, SYNC_ENV } from "./test-access-api.ts";

const NOW = Date.parse("2026-12-10T12:00:00.000Z");
const ROOT = "root@example.com";

async function setup(env: Partial<AppEnv> = {}) {
  const repo = new MemoryRepo();
  await repo.claimBootstrap(ROOT, new Date(NOW).toISOString(), "configured");
  await seedUser(repo, "u-a", "alice@example.com");
  await seedUser(repo, "u-b", "bob@example.com", "user", { disabled: true });
  await seedUser(repo, "u-c", "carol@example.com", "admin");
  const api = new FakeAccessApi();
  const e = makeEnv({ ...SYNC_ENV, ...env });
  const sync = () => syncAccessPolicy(e, repo, { fetch: api.fetch, now: NOW });
  return { repo, api, env: e, sync };
}

describe("accessSyncConfig", () => {
  it("is off unless all three settings are set (empty counts as unset)", () => {
    expect(accessSyncConfig(makeEnv(SYNC_ENV)).ok).toBe(true);
    expect(accessSyncConfig(makeEnv({ ...SYNC_ENV, CF_ACCESS_API_TOKEN: " " }))).toEqual({
      ok: false,
      missing: ["CF_ACCESS_API_TOKEN"],
    });
    expect(accessSyncConfig(makeEnv())).toEqual({
      ok: false,
      missing: ["CF_ACCESS_API_TOKEN", "CF_ACCOUNT_ID", "ACCESS_POLICY_ID"],
    });
  });
});

describe("syncAccessPolicy", () => {
  it("writes one email rule per enabled user, keeping the other policy settings", async () => {
    const { api, sync } = await setup();
    expect(await sync()).toEqual({ ok: true, changed: true });
    expect(api.emails()).toEqual(["alice@example.com", "carol@example.com", ROOT]);
    const put = api.puts()[0];
    expect(put?.auth).toBe(`Bearer ${API_TOKEN}`);
    expect(put?.body).toEqual({
      name: "FlareStream admins",
      decision: "allow",
      exclude: [],
      require: [{ login_method: { id: "login-method-1" } }],
      session_duration: "24h",
      include: [
        { email: { email: "alice@example.com" } },
        { email: { email: "carol@example.com" } },
        { email: { email: ROOT } },
      ],
    });
  });

  it("is idempotent: an up-to-date policy is read, not written", async () => {
    const { api, sync } = await setup();
    await sync();
    api.calls = [];
    expect(await sync()).toEqual({ ok: true, changed: false });
    expect(api.calls.map((c) => c.method)).toEqual(["GET"]);
  });

  it("drops disabled and deleted users", async () => {
    const { api, repo, sync } = await setup();
    await sync();
    await repo.updateUser({ ...must(await repo.getUser("u-a")), disabled: true });
    await repo.deleteUserCascade("u-c");
    expect((await sync()).ok).toBe(true);
    expect(api.emails()).toEqual([ROOT]);
  });

  it("always keeps the root admin and BOOTSTRAP_ADMIN_EMAIL", async () => {
    const { api, repo, sync } = await setup({ BOOTSTRAP_ADMIN_EMAIL: " Owner@Example.com " });
    // even a root row disabled by hand (an old database) stays in
    const root = must(await repo.getUser(BOOTSTRAP_USER_ID));
    await repo.updateUser({ ...root, disabled: true });
    await sync();
    expect(api.emails()).toContain(ROOT);
    expect(api.emails()).toContain("owner@example.com");
  });

  it("refuses to write an empty include list", async () => {
    const repo = new MemoryRepo(); // only the unclaimed bootstrap row: no email at all
    const api = new FakeAccessApi();
    const res = await syncAccessPolicy(makeEnv(SYNC_ENV), repo, { fetch: api.fetch, now: NOW });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/refusing to write an Access policy with no emails/);
    expect(api.puts()).toEqual([]);
    expect(api.emails()).toEqual(["old@example.com"]);
  });

  it("leaves a policy that is not an Allow policy alone", async () => {
    const { api, sync } = await setup();
    api.policy["decision"] = "bypass";
    const res = await sync();
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/not "allow"/);
    expect(api.puts()).toEqual([]);
  });

  it("surfaces API errors without the token, in the result and the log", async () => {
    const { api, sync } = await setup();
    api.failWith = { status: 403, message: `Authentication error for ${API_TOKEN}` };
    const logged: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    const res = await sync();
    spy.mockRestore();
    expect(res.ok).toBe(false);
    expect(res.error).toContain("HTTP 403");
    expect(res.error).toContain("10000: Authentication error");
    expect(res.error).not.toContain(API_TOKEN);
    expect(logged.join("\n")).toContain("HTTP 403");
    expect(logged.join("\n")).not.toContain(API_TOKEN);
  });

  it("gives up on a Cloudflare API that does not answer", async () => {
    const { api, env, repo } = await setup();
    api.hang = true;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await syncAccessPolicy(env, repo, { fetch: api.fetch, now: NOW, timeoutMs: 5 });
    spy.mockRestore();
    expect(res).toEqual({
      ok: false,
      error: "Cloudflare API did not answer the policy GET in time",
    });
  });

  it("does nothing when not configured", async () => {
    const api = new FakeAccessApi();
    const res = await syncAccessPolicy(makeEnv(), new MemoryRepo(), { fetch: api.fetch, now: NOW });
    expect(res).toEqual({ ok: true, skipped: true });
    expect(api.calls).toEqual([]);
  });
});

describe("accessSyncStatus", () => {
  it("compares the live policy with the users and reports the last outcome", async () => {
    const { api, env, repo, sync } = await setup();
    const opts = { fetch: api.fetch, now: NOW };
    expect(await accessSyncStatus(env, repo, opts)).toEqual({
      enabled: true,
      missing: [],
      lastSyncAt: null,
      lastError: null,
      emailsInPolicy: 1,
      expectedEmails: 3,
      inSync: false,
    });
    await sync();
    expect(await accessSyncStatus(env, repo, opts)).toMatchObject({
      lastSyncAt: "2026-12-10T12:00:00.000Z",
      lastError: null,
      emailsInPolicy: 3,
      inSync: true,
    });
    // an extra non-email rule (e.g. everyone) is drift too
    api.policy["include"] = [...(api.policy["include"] as object[]), { everyone: {} }];
    expect((await accessSyncStatus(env, repo, opts)).inSync).toBe(false);
  });

  it("says when it is off, and which settings are missing", async () => {
    const api = new FakeAccessApi();
    const env = makeEnv({ CF_ACCOUNT_ID: "acct" });
    const st = await accessSyncStatus(env, new MemoryRepo(), { fetch: api.fetch, now: NOW });
    expect(st).toMatchObject({
      enabled: false,
      missing: ["CF_ACCESS_API_TOKEN", "ACCESS_POLICY_ID"],
      emailsInPolicy: null,
      inSync: null,
    });
    expect(api.calls).toEqual([]);
  });
});

describe("daily cron", () => {
  it("reconciles drift on the daily run only", async () => {
    const { api, env, repo } = await setup();
    const open = async () => null;
    api.setEmails(["intruder@example.net"]);
    await runScheduled(IMPORT_CRON, env, repo, NOW, {}, open, undefined, api.fetch);
    expect(api.calls).toEqual([]);
    await runScheduled(DAILY_CRON, env, repo, NOW, {}, open, undefined, api.fetch);
    expect(api.emails()).toEqual(["alice@example.com", "carol@example.com", ROOT]);
  });
});
