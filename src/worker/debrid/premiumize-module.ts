/**
 * Premiumize as a debrid module (registry.ts): client and health check. No library listing
 * or clean-up: Premiumize transfers and cloud files carry no info hash, so FlareStream
 * could not tell its own torrents apart (and directdl, the usual path, adds nothing).
 */
import { DEBRID_PROVIDER_INFO } from "@shared/debrid-providers.ts";
import { BadData } from "../diagnostics/probe.ts";
import type { DebridModule } from "./module.ts";
import { createPremiumizeProvider } from "./premiumize.ts";
import {
  isAccount,
  PREMIUMIZE_ACCOUNT_URL,
  PREMIUMIZE_BASE,
  premiumUntil,
  readPremiumizeError,
} from "./premiumize-api.ts";

export const premiumizeModule: DebridModule = {
  descriptor: DEBRID_PROVIDER_INFO.premiumize,
  create: (apiKey, deps) => createPremiumizeProvider(apiKey, deps),
  readError: readPremiumizeError,
  health: {
    hosts: [new URL(PREMIUMIZE_BASE).host],
    check: async (ctx, apiKey) => {
      const body = await ctx.json<unknown>(PREMIUMIZE_ACCOUNT_URL, {
        headers: { authorization: `Bearer ${apiKey.trim()}` },
      });
      if (!isAccount(body)) {
        // business errors (a rejected key too) come back as HTTP 200 envelopes
        const code = readPremiumizeError(body).providerCode ?? "";
        const known = /^[a-z_]{1,40}$/.test(code) ? ` (${code})` : "";
        throw new BadData(`no account in the answer${known}`);
      }
      return premiumUntil(body, Date.now()) ? "premium" : "free (premium needed)";
    },
  },
  learnedCachedColumn: null,
};
