import { describe, expect, it } from "vite-plus/test";
import { addAccountFormSchema, editAccountFormSchema } from "./account-form-schema.ts";

const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.success ? [] : (r.error?.issues.map((i) => i.message) ?? []);

describe("addAccountFormSchema", () => {
  const v = { name: "Shared", provider: "torbox" as const, apiKey: "abcdefgh1234", maxAddons: 1 };

  it("accepts a limit from 1 to 100", () => {
    expect(addAccountFormSchema.safeParse(v).success).toBe(true);
    expect(addAccountFormSchema.safeParse({ ...v, maxAddons: 100 }).success).toBe(true);
    expect(messages(addAccountFormSchema.safeParse({ ...v, maxAddons: 101 }))).toEqual([
      "At most 100.",
    ]);
    expect(messages(addAccountFormSchema.safeParse({ ...v, maxAddons: 0 }))).toEqual([
      "At least 1.",
    ]);
  });
});

describe("editAccountFormSchema", () => {
  const schema = editAccountFormSchema({ addonCount: 3 });

  it("allows a blank key (keep the stored one)", () => {
    expect(schema.safeParse({ name: "Shared", apiKey: "", maxAddons: 3 }).success).toBe(true);
  });

  it("rejects a too-short replacement key", () => {
    expect(messages(schema.safeParse({ name: "Shared", apiKey: "abc", maxAddons: 3 }))).toEqual([
      "Paste the full API key.",
    ]);
  });

  it("won't lower the limit below current usage", () => {
    expect(messages(schema.safeParse({ name: "Shared", apiKey: "", maxAddons: 2 }))).toEqual([
      "3 people use it now. Move or remove some addons first.",
    ]);
  });

  it("an unused account can go down to 1", () => {
    const unused = editAccountFormSchema({ addonCount: 0 });
    expect(unused.safeParse({ name: "x", apiKey: "", maxAddons: 1 }).success).toBe(true);
  });
});
