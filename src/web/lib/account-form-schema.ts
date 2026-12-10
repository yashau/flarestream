/** Validation for the add/edit debrid account forms. */
import { createAccountSchema, MAX_ADDONS_LIMIT, type DebridAccount } from "@shared/api.ts";
import { z } from "zod";

const maxAddons = z
  .number()
  .int("Whole people only.")
  .min(1, "At least 1.")
  .max(MAX_ADDONS_LIMIT, `At most ${MAX_ADDONS_LIMIT}.`);

/** The limit is validated for both providers but only sent for TorBox (see toCreateAccountInput). */
export const addAccountFormSchema = z.object({
  name: createAccountSchema.shape.name,
  provider: createAccountSchema.shape.provider,
  apiKey: createAccountSchema.shape.apiKey,
  maxAddons,
});

/** Blank key keeps the stored one; the limit can't go below current usage (server says 409). */
export function editAccountFormSchema(account: Pick<DebridAccount, "addonCount">) {
  return z.object({
    name: createAccountSchema.shape.name,
    apiKey: z
      .string()
      .trim()
      .refine((k) => k === "" || (k.length >= 8 && k.length <= 200), "Paste the full API key."),
    maxAddons: maxAddons.min(
      Math.max(1, account.addonCount),
      `${account.addonCount} people use it now. Move or remove some addons first.`,
    ),
  });
}
