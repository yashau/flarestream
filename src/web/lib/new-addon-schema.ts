/** Validation for the new-addon form (flat fields, mapped to CreateAddonInput on submit). */
import { createAddonSchema, newAccountSchema } from "@shared/api.ts";
import { z } from "zod";

const FIELD_FOR: Record<string, "newProvider" | "newApiKey" | "newAccountName"> = {
  provider: "newProvider",
  apiKey: "newApiKey",
  name: "newAccountName",
};

const FRIENDLY: Partial<Record<string, string>> = {
  newApiKey: "Paste the full API key.",
};

export const newAddonFormSchema = z
  .object({
    recipient: createAddonSchema.shape.recipient,
    name: createAddonSchema.shape.name.unwrap(),
    templateId: z.string().min(1).nullable(),
    accountMode: z.enum(["existing", "new"]),
    debridAccountId: z.string(),
    newProvider: newAccountSchema.shape.provider,
    newApiKey: z.string(),
    newAccountName: z.string(),
  })
  .superRefine((v, ctx) => {
    if (v.accountMode === "existing") {
      if (v.debridAccountId === "") {
        ctx.addIssue({ code: "custom", path: ["debridAccountId"], message: "Choose an account." });
      }
      return;
    }
    const parsed = newAccountSchema.safeParse({
      provider: v.newProvider,
      apiKey: v.newApiKey,
      name: v.newAccountName.trim() || undefined,
    });
    if (parsed.success) return;
    for (const issue of parsed.error.issues) {
      const field = FIELD_FOR[String(issue.path[0])] ?? "newApiKey";
      ctx.addIssue({ code: "custom", path: [field], message: FRIENDLY[field] ?? issue.message });
    }
  });
