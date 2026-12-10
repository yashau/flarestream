import type { DebridAccount, User } from "@shared/api.ts";
import { describe, expect, it } from "vite-plus/test";
import { ApiRequestError } from "./api-client.ts";
import {
  deleteUserEffects,
  editableUserFields,
  editUserValues,
  grantableAccounts,
  inviteText,
  isRoot,
  personOptions,
  rootOnlyAccount,
  toggleGrant,
  toUpdateUserInput,
  userRefusal,
  userStatus,
} from "./users.ts";

const user = (id: string, over: Partial<User> = {}): User => ({
  id,
  email: `${id}@example.com`,
  nickname: "",
  role: "user",
  disabled: false,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  grants: [],
  counts: { addons: 0, templates: 0, accounts: 0 },
  ...over,
});

const account = (id: string, ownerUserId: string): DebridAccount => ({
  id,
  name: id,
  provider: "torbox",
  keyHint: "abcd",
  createdAt: "2026-12-01T00:00:00Z",
  addonCount: 0,
  maxAddons: 3,
  ownerUserId,
  owner: { id: ownerUserId, email: `${ownerUserId}@example.com`, nickname: "" },
  grantedTo: [],
});

describe("inviteText", () => {
  it("gives the admin URL and the email to sign in with", () => {
    const text = inviteText("https://stream.example.com", user("bob", { nickname: "Bob" }));
    expect(text).toContain("Hi Bob,");
    expect(text).toContain("https://stream.example.com/");
    expect(text).toContain("sign in with bob@example.com");
  });
});

describe("deleteUserEffects", () => {
  it("states exactly what goes: addons (install links stop), templates, own accounts", () => {
    const lines = deleteUserEffects(
      user("b", { counts: { addons: 2, templates: 1, accounts: 3 } }),
    );
    expect(lines[0]).toMatch(/^2 addons.*install links stop working/);
    expect(lines[1]).toBe("1 template.");
    expect(lines[2]).toMatch(/^3 debrid accounts they added/);
    expect(lines).toHaveLength(4);
  });
});

describe("userRefusal", () => {
  const conflict = (error: string, code?: string) =>
    new ApiRequestError(409, code ? { error, code } : { error });

  it("explains each 409 the server sends", () => {
    expect(userRefusal(conflict("you cannot delete yourself"))).toMatch(/yourself/);
    expect(userRefusal(conflict("this is the last enabled admin"))).toMatch(/last enabled admin/);
    expect(
      userRefusal(conflict("other people's addons use this user's debrid accounts (a1); move")),
    ).toMatch(/Move those addons/);
    expect(userRefusal(conflict("nope", "root_protected"))).toMatch(/owner/);
    expect(userRefusal(conflict("something new"))).toBe("Something new");
  });

  it("passes other errors through", () => {
    expect(userRefusal(new ApiRequestError(400, { error: "bad grant" }))).toBe("bad grant");
  });
});

describe("grants", () => {
  const users = [user("adm", { role: "admin" }), user("adm2", { role: "admin" }), user("u")];
  const accounts = [account("a-adm", "adm"), account("a-adm2", "adm2"), account("a-u", "u")];

  it("offers only admins' accounts, never the person's own", () => {
    expect(grantableAccounts(accounts, users, "u").map((a) => a.id)).toEqual(["a-adm", "a-adm2"]);
    expect(grantableAccounts(accounts, users, "adm").map((a) => a.id)).toEqual(["a-adm2"]);
  });

  it("toggles one account", () => {
    expect(toggleGrant(["a"], "b", true)).toEqual(["a", "b"]);
    expect(toggleGrant(["a", "b"], "a", false)).toEqual(["b"]);
    expect(toggleGrant(["a"], "a", true)).toEqual(["a"]);
  });
});

describe("toUpdateUserInput", () => {
  const u = user("u", { nickname: "Al", grants: ["x", "y"] });

  it("sends nothing when nothing changed (grant order ignored)", () => {
    expect(toUpdateUserInput(u, { ...editUserValues(u), grants: ["y", "x"] })).toEqual({});
  });

  it("sends only what changed, grants as the whole new set", () => {
    expect(
      toUpdateUserInput(u, {
        nickname: " Alice ",
        role: "admin",
        disabled: true,
        grants: ["x"],
      }),
    ).toEqual({ nickname: "Alice", role: "admin", disabled: true, grants: ["x"] });
  });
});

describe("editableUserFields", () => {
  it("never lets you demote, disable or delete yourself", () => {
    expect(editableUserFields(user("me", { role: "admin" }), "me")).toEqual({
      nickname: true,
      role: false,
      disabled: false,
      delete: false,
    });
    expect(editableUserFields(user("other"), "me")).toEqual({
      nickname: true,
      role: true,
      disabled: true,
      delete: true,
    });
  });

  it("protects the root admin; only the root edits its own nickname", () => {
    const root = { ...user("root", { role: "admin" }), root: true };
    expect(isRoot(root)).toBe(true);
    expect(isRoot(user("x"))).toBe(false);
    expect(editableUserFields(root, "me")).toEqual({
      nickname: false,
      role: false,
      disabled: false,
      delete: false,
    });
    expect(editableUserFields(root, "root").nickname).toBe(true);
  });
});

describe("rootOnlyAccount", () => {
  it("makes the root's own accounts read-only for everyone but the root", () => {
    const owned = { ...account("r", "root"), rootOwned: true };
    expect(rootOnlyAccount(owned, false)).toBe(true);
    expect(rootOnlyAccount(owned, true)).toBe(false);
    expect(rootOnlyAccount(account("x", "adm"), false)).toBe(false);
  });
});

describe("labels", () => {
  it("lists people for the person filter, everyone first", () => {
    expect(
      personOptions([user("zed", { nickname: "Zed" }), user("amy", { nickname: "Amy" })]),
    ).toEqual([
      { value: "", label: "Everyone" },
      { value: "amy", label: "Amy" },
      { value: "zed", label: "Zed" },
    ]);
  });

  it("shows status", () => {
    expect(userStatus(user("a"))).toBe("Active");
    expect(userStatus(user("a", { disabled: true }))).toBe("Disabled");
    expect(userStatus(user("bootstrap", { email: null }))).toBe("Not claimed yet");
  });
});
