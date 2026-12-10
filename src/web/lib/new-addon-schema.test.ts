import { describe, expect, it } from "vite-plus/test";
import type { NewAddonFormValues } from "./accounts.ts";
import { newAddonFormSchema } from "./new-addon-schema.ts";

const base: NewAddonFormValues = {
  recipient: "Alice",
  name: "FlareStream",
  templateId: null,
  accountMode: "existing",
  debridAccountId: "acc1",
  newProvider: "torbox",
  newApiKey: "",
  newAccountName: "",
};

const issuesFor = (v: NewAddonFormValues) => {
  const r = newAddonFormSchema.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => [i.path.join("."), i.message]);
};

describe("newAddonFormSchema", () => {
  it("accepts an existing account and ignores the empty key fields", () => {
    expect(issuesFor(base)).toEqual([]);
  });

  it("requires an account in existing mode", () => {
    expect(issuesFor({ ...base, debridAccountId: "" })).toEqual([
      ["debridAccountId", "Choose an account."],
    ]);
  });

  it("requires a plausible key in new-key mode, reported on the key field", () => {
    expect(issuesFor({ ...base, accountMode: "new", newApiKey: "short" })).toEqual([
      ["newApiKey", "Paste the full API key."],
    ]);
  });

  it("accepts their own key with no account name", () => {
    expect(
      issuesFor({ ...base, accountMode: "new", debridAccountId: "", newApiKey: "abcdefgh1234" }),
    ).toEqual([]);
  });

  it("still validates the recipient", () => {
    expect(issuesFor({ ...base, recipient: "  " }).map(([path]) => path)).toEqual(["recipient"]);
  });
});
