/** Real-Debrid as a debrid module (registry.ts): client, library, clean-up, health check. */
import { DEBRID_PROVIDER_INFO } from "@shared/debrid-providers.ts";
import { BadData } from "../diagnostics/probe.ts";
import { rdLibraryFiles } from "../library/rd-files.ts";
import type { DebridModule } from "./module.ts";
import { createRealDebridProvider, RD_BASE, readRealDebridError } from "./realdebrid.ts";
import { fetchRealDebridLibrary, realDebridLibraryAdmin } from "./realdebrid-library.ts";

export const REAL_DEBRID_USER_URL = `${RD_BASE}/user`;

export const realDebridModule: DebridModule = {
  descriptor: DEBRID_PROVIDER_INFO.realdebrid,
  create: (apiKey, deps) => createRealDebridProvider(apiKey, deps),
  readError: readRealDebridError,
  health: {
    hosts: [new URL(RD_BASE).host],
    check: async (ctx, apiKey) => {
      const body = await ctx.json<{ type?: unknown }>(REAL_DEBRID_USER_URL, {
        headers: { authorization: `Bearer ${apiKey}` },
      });
      if (typeof body?.type !== "string") throw new BadData("no account in the answer");
      return body.type === "premium" ? "premium" : `${body.type} (premium needed)`;
    },
  },
  fetchLibrary: fetchRealDebridLibrary,
  // its availability check lists no files: read the torrents' own file lists
  libraryFiles: rdLibraryFiles,
  libraryAdmin: realDebridLibraryAdmin,
  learnedCachedColumn: "realdebrid_cached_at",
};
