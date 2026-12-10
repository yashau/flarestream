/** TorBox as a debrid module (registry.ts): client, library, clean-up, health check. */
import { DEBRID_PROVIDER_INFO } from "@shared/debrid-providers.ts";
import { BadData } from "../diagnostics/probe.ts";
import type { DebridModule } from "./module.ts";
import { createTorboxProvider, TORBOX_BASE, TORBOX_PLAN_NAMES } from "./torbox.ts";
import { readTorboxError } from "./torbox-api.ts";
import { fetchTorboxLibrary, torboxLibraryAdmin } from "./torbox-library.ts";

export const TORBOX_USER_URL = `${TORBOX_BASE}/user/me`;

export const torboxModule: DebridModule = {
  descriptor: DEBRID_PROVIDER_INFO.torbox,
  create: (apiKey, deps) => createTorboxProvider(apiKey, deps),
  readError: readTorboxError,
  health: {
    hosts: [new URL(TORBOX_BASE).host],
    check: async (ctx, apiKey) => {
      const body = await ctx.json<{ success?: unknown; data?: { plan?: unknown } | null }>(
        TORBOX_USER_URL,
        { headers: { authorization: `Bearer ${apiKey}` } },
      );
      if (body?.success !== true || !body.data) throw new BadData("no account in the answer");
      const plan =
        typeof body.data.plan === "number" ? TORBOX_PLAN_NAMES[body.data.plan] : undefined;
      return `${plan ?? "unknown"} plan`;
    },
  },
  fetchLibrary: fetchTorboxLibrary,
  libraryAdmin: torboxLibraryAdmin,
  learnedCachedColumn: "torbox_cached_at",
};
