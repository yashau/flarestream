import { describe, expect, it } from "vite-plus/test";
import {
  accountChoice,
  canAssign,
  defaultAccountName,
  firstAvailableAccount,
  firstAvailablePicker,
  pickerAccounts,
  pickerChoice,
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

describe("toCreateAddonInput owner", () => {
  const v: NewAddonFormValues = {
    recipient: "TV",
    name: "FlareStream",
    templateId: null,
    accountMode: "existing",
    debridAccountId: "acc",
    newProvider: "torbox",
    newApiKey: "",
    newAccountName: "",
  };

  it("sends ownerUserId only when an admin picked someone", () => {
    expect(toCreateAddonInput(v, "u2")).toMatchObject({
      ownerUserId: "u2",
      debridAccountId: "acc",
    });
    expect(toCreateAddonInput(v)).not.toHaveProperty("ownerUserId");
  });
});

describe("defaultAccountName", () => {
  it("mirrors the server default", () => {
    expect(defaultAccountName("Alice", "torbox")).toBe("Alice · TorBox");
    expect(defaultAccountName(" ", "realdebrid")).toBe("Name · Real-Debrid");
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

describe("pickerAccounts / pickerChoice", () => {
  const full = (id: string, name: string) => ({
    id,
    name,
    provider: "torbox" as const,
    keyHint: "abcd",
    createdAt: "2026-12-01T00:00:00Z",
    addonCount: 2,
    maxAddons: 2,
  });

  it("adds usage for accounts the caller can see; shared ones carry only full", () => {
    const usable = [
      { id: "own", name: "Mine", provider: "torbox" as const, access: "own" as const, full: false },
      {
        id: "g",
        name: "Family",
        provider: "torbox" as const,
        access: "granted" as const,
        full: false,
      },
    ];
    const [own, shared] = pickerAccounts(usable, [full("own", "Mine")]);
    expect(own).toMatchObject({ full: true, shared: false, capacity: { addonCount: 2 } });
    expect(pickerChoice(own!)).toMatchObject({ disabled: true, usage: "Full · 2 / 2 people" });
    expect(shared).toMatchObject({ full: false, shared: true, capacity: null });
    expect(pickerChoice(shared!)).toMatchObject({
      disabled: false,
      usage: "Has room",
      shared: true,
    });
    expect(firstAvailablePicker([own!, shared!])?.id).toBe("g");
  });

  it("keeps the addon's current shared account selectable even when full", () => {
    const [g] = pickerAccounts(
      [{ id: "g", name: "Family", provider: "torbox", access: "granted", full: true }],
      [],
    );
    expect(pickerChoice(g!)).toMatchObject({ disabled: true, usage: "Full" });
    expect(pickerChoice(g!, "g").disabled).toBe(false);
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
