/** Debrid-Link as a debrid module (registry.ts): client, library, clean-up, health check. */
import { DEBRID_PROVIDER_INFO } from "@shared/debrid-providers.ts";
import { BadData } from "../diagnostics/probe.ts";
import { createDebridLinkProvider, SERVER_DETECTED_NOTE } from "./debridlink.ts";
import { DEBRIDLINK_BASE, readDebridLinkError, type DlAccount } from "./debridlink-api.ts";
import {
  debridLinkLibraryAdmin,
  debridLinkLibraryFiles,
  fetchDebridLinkLibrary,
} from "./debridlink-library.ts";
import type { DebridModule } from "./module.ts";

export const DEBRIDLINK_ACCOUNT_URL = `${DEBRIDLINK_BASE}/account/infos`;

const ACCOUNT_TYPES: Record<number, string> = { 0: "free", 1: "premium", 2: "lifetime premium" };

export const debridLinkModule: DebridModule = {
  descriptor: DEBRID_PROVIDER_INFO.debridlink,
  create: (apiKey, deps) => createDebridLinkProvider(apiKey, deps),
  readError: readDebridLinkError,
  health: {
    hosts: [new URL(DEBRIDLINK_BASE).host],
    check: async (ctx, apiKey) => {
      const body = await ctx.json<{ success?: unknown; value?: DlAccount | null }>(
        DEBRIDLINK_ACCOUNT_URL,
        { headers: { authorization: `Bearer ${apiKey}` } },
      );
      const type = body?.value?.accountType;
      if (body?.success !== true || typeof type !== "number") {
        throw new BadData("no account in the answer");
      }
      const plan = ACCOUNT_TYPES[type] ?? "unknown";
      const server = body.value?.serverDetected === true ? `; ${SERVER_DETECTED_NOTE}` : "";
      return `${type === 0 ? "free (premium needed)" : plan}${server}`;
    },
  },
  fetchLibrary: fetchDebridLinkLibrary,
  // its availability check lists no files: read the torrents' own file lists
  libraryFiles: debridLinkLibraryFiles,
  libraryAdmin: debridLinkLibraryAdmin,
  learnedCachedColumn: null,
};
