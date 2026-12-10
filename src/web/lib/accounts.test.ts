import { describe, expect, it } from "vite-plus/test";
import {
  accountChoice,
  canAssign,
  defaultAccountName,
  firstAvailableAccount,
  isFull,
  toCreateAccountInput,
  toCreateAddonInput,
  toUpdateAccountInput,
  usageLabel,
  type NewAddonFormValues,
} from "./accounts.ts";

const torbox = (id: string, addonCount: number, maxAddons: number) => ({
  id,
  provider: "torbox" as const,
  addonCount,
  maxAddons,
});
const rd = (id: string, addonCount: number) => ({
  id,
  provider: "realdebrid" as const,
  addonCount,
  maxAddons: 1,
});

describe("isFull / usageLabel", () => {
  it("is full when usage reaches the limit", () => {
    expect(isFull(torbox("a", 2, 3))).toBe(false);
    expect(isFull(torbox("a", 3, 3))).toBe(true);
    expect(isFull(rd("r", 1))).toBe(true);
  });

  it("labels TorBox as n / max and Real-Debrid as one person per key", () => {
    expect(usageLabel(torbox("a", 2, 5))).toBe("2 / 5 people");
    expect(usageLabel(torbox("a", 0, 1))).toBe("0 / 1 person");
    expect(usageLabel(rd("r", 0))).toBe("Free · 1 person per key");
    expect(usageLabel(rd("r", 1))).toBe("In use · 1 person per key");
  });
});

describe("canAssign / firstAvailableAccount", () => {
  it("allows the current account even when full, but not other full accounts", () => {
    expect(canAssign(rd("r", 1), "r")).toBe(true);
    expect(canAssign(rd("r", 1), "other")).toBe(false);
    expect(canAssign(torbox("t", 1, 2))).toBe(true);
  });

  it("picks the first account with room", () => {
    expect(firstAvailableAccount([rd("r", 1), torbox("t", 1, 2)])?.id).toBe("t");
    expect(firstAvailableAccount([rd("r", 1)])).toBeNull();
    expect(firstAvailableAccount([])).toBeNull();
  });
});

describe("toCreateAddonInput", () => {
  const values: NewAddonFormValues = {
    recipient: "Alice",
    name: "FlareStream",
    templateId: "preset:default",
    accountMode: "existing",
    debridAccountId: "acc1",
    newProvider: "realdebrid",
    newApiKey: "secret-key-123",
    newAccountName: "",
  };

  it("sends only debridAccountId for an existing account", () => {
    expect(toCreateAddonInput(values)).toEqual({
      recipient: "Alice",
      name: "FlareStream",
      templateId: "preset:default",
      debridAccountId: "acc1",
    });
  });

  it("sends only newAccount for their own key, omitting a blank name", () => {
    const input = toCreateAddonInput({ ...values, accountMode: "new" });
    expect(input).toEqual({
      recipient: "Alice",
      name: "FlareStream",
      templateId: "preset:default",
      newAccount: { provider: "realdebrid", apiKey: "secret-key-123" },
    });
    expect("debridAccountId" in input).toBe(false);
  });

  it("keeps a trimmed custom account name", () => {
    const input = toCreateAddonInput({
      ...values,
      accountMode: "new",
      newAccountName: "  Alice RD ",
    });
    expect(input.newAccount?.name).toBe("Alice RD");
  });
});

describe("defaultAccountName", () => {
  it("mirrors the server default", () => {
    expect(defaultAccountName("Alice", "torbox")).toBe("Alice · TorBox");
    expect(defaultAccountName(" ", "realdebrid")).toBe("Recipient · Real-Debrid");
  });
});

describe("toCreateAccountInput", () => {
  const v = { name: "Shared", provider: "torbox" as const, apiKey: "abcdefgh1234", maxAddons: 4 };

  it("sends the limit for TorBox", () => {
    expect(toCreateAccountInput(v)).toEqual(v);
  });

  it("leaves the limit out for Real-Debrid", () => {
    expect(toCreateAccountInput({ ...v, provider: "realdebrid" })).toEqual({
      name: "Shared",
      provider: "realdebrid",
      apiKey: "abcdefgh1234",
    });
  });
});

describe("toUpdateAccountInput", () => {
  const tb = { name: "Shared", provider: "torbox" as const, maxAddons: 3 };

  it("sends nothing when nothing changed and the key is blank", () => {
    expect(toUpdateAccountInput(tb, { name: " Shared ", apiKey: "  ", maxAddons: 3 })).toEqual({});
  });

  it("sends only the changed fields", () => {
    expect(
      toUpdateAccountInput(tb, { name: "Family", apiKey: "newkey12345", maxAddons: 5 }),
    ).toEqual({ name: "Family", apiKey: "newkey12345", maxAddons: 5 });
  });

  it("never sends a limit for Real-Debrid", () => {
    const r = { name: "RD", provider: "realdebrid" as const, maxAddons: 1 };
    expect(toUpdateAccountInput(r, { name: "RD", apiKey: "", maxAddons: 4 })).toEqual({});
  });
});

describe("accountChoice", () => {
  it("names the provider once, even when the account name already ends with it", () => {
    expect(accountChoice({ ...rd("b", 0), name: "Bob · Real-Debrid" })).toMatchObject({
      title: "Bob · Real-Debrid",
      provider: null,
      usage: "Free · 1 person per key",
      disabled: false,
    });
    expect(accountChoice({ ...torbox("f", 2, 5), name: "Family" })).toMatchObject({
      title: "Family",
      provider: "TorBox",
      usage: "2 / 5 people",
    });
  });

  it("disables full accounts unless the addon already uses them", () => {
    const full = { ...torbox("f", 3, 3), name: "Family" };
    expect(accountChoice(full)).toMatchObject({ disabled: true, usage: "Full · 3 / 3 people" });
    expect(accountChoice(full, "f")).toMatchObject({ disabled: false, usage: "3 / 3 people" });
    expect(accountChoice({ ...rd("b", 1), name: "Bob" })).toMatchObject({
      disabled: true,
      usage: "In use · 1 person per key",
    });
  });
});
