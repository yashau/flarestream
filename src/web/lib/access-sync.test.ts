import type { AccessSyncStatus } from "@shared/api.ts";
import { describe, expect, it } from "vite-plus/test";
import { accessSyncLine, accessSyncOutcome, canSignInNote } from "./access-sync.ts";

describe("access sync", () => {
  it("reads accessSync from a user response only when present", () => {
    expect(accessSyncOutcome({ id: "u" })).toBeNull();
    expect(accessSyncOutcome({ accessSync: { ok: true } })).toEqual({ ok: true });
    expect(accessSyncOutcome({ accessSync: { ok: false, error: "403" } })).toEqual({
      ok: false,
      error: "403",
    });
  });

  it("says whether the new person can sign in now", () => {
    expect(canSignInNote(null)).toBeNull();
    expect(canSignInNote({ ok: true, changed: true })).toMatch(/can sign in now/);
    expect(canSignInNote({ ok: true, skipped: true })).toMatch(/by hand/);
    expect(canSignInNote({ ok: false, error: "403" })).toMatch(/by hand.*\(403\)/);
  });

  it("summarises the sign-in list", () => {
    const base: AccessSyncStatus = {
      enabled: true,
      missing: [],
      lastSyncAt: null,
      lastError: null,
      emailsInPolicy: 3,
      expectedEmails: 3,
      inSync: true,
    };
    expect(accessSyncLine(base)).toBe("Sign-in list: in sync (3 emails)");
    expect(accessSyncLine({ ...base, inSync: false })).toBe("Sign-in list: out of sync");
    expect(accessSyncLine({ ...base, lastError: "boom" })).toMatch(/failed \(boom\)/);
    expect(accessSyncLine({ ...base, enabled: false, inSync: null })).toMatch(/by hand/);
  });
});
