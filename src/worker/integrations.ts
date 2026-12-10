/**
 * All external integrations (TMDB / TVDB / Cinemeta / IMDb, torrent sources, TorBox, Real-Debrid)
 * behind the IntegrationFactories contract.
 */
import { resolveKitsu } from "./anime/index.ts";
import type { IntegrationFactories } from "./core/types.ts";
import { createDebridProvider, createUsenetProvider } from "./debrid/index.ts";
import { createMetaProvider } from "./meta/provider.ts";
import { parseMediaRequest } from "./meta/request.ts";
import { resolveInfoHashes } from "./sources/infohash.ts";
import { createSource } from "./sources/registry.ts";

export const integrations: IntegrationFactories = {
  parseMediaRequest,
  createMetaProvider,
  createSource,
  resolveInfoHashes,
  createDebridProvider,
  createUsenetProvider,
  resolveKitsu,
};
