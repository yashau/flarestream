/**
 * Listing and removing torrents in a debrid account, for the library clean-up
 * (src/worker/library-cleanup.ts). Only ever asked to remove torrents FlareStream added.
 * Each service implements it in its module (DebridModule.libraryAdmin), present exactly when
 * its descriptor has capabilities.libraryCleanup.
 */
import type { DebridProviderId } from "@shared/api.ts";
import { DebridError, PROVIDER_NAMES } from "./common.ts";
import { debridModule } from "./registry.ts";

export interface AccountTorrent {
  /** provider torrent id */
  id: string;
  /** lowercase info hash */
  hash: string;
  name: string;
  /** downloaded and present (a finished torrent holds no download slot) */
  finished: boolean;
}

export interface LibraryAdmin {
  list(): Promise<AccountTorrent[]>;
  remove(id: string): Promise<void>;
}

/** Real-Debrid clean-up page size (kept here for existing importers) */
export { RD_PAGE, RD_MAX_PAGES } from "./realdebrid-library.ts";

export function createLibraryAdmin(
  provider: DebridProviderId,
  apiKey: string,
  opts: { timeoutMs?: number } = {},
): LibraryAdmin {
  const make = debridModule(provider).libraryAdmin;
  if (!make) {
    throw new DebridError(
      `${PROVIDER_NAMES[provider]} accounts can't be cleaned up (no library API)`,
      "provider",
    );
  }
  return make(apiKey.trim(), opts);
}
