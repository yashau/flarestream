import type { DebridProviderId } from "@shared/api.ts";
import type { DebridProvider, EngineApi, UsenetProvider } from "../core/types.ts";
import { createRealDebridProvider } from "./realdebrid.ts";
import { createTorboxProvider } from "./torbox.ts";
import { createTorboxUsenet } from "./torbox-usenet.ts";

export function createDebridProvider(
  provider: DebridProviderId,
  apiKey: string,
  deps: { selectFile: EngineApi["selectFile"]; cache?: KVNamespace },
): DebridProvider {
  switch (provider) {
    case "torbox":
      return createTorboxProvider(apiKey, deps);
    case "realdebrid":
      return createRealDebridProvider(apiKey, deps);
  }
}

/** TorBox Usenet (Pro plans); null for providers without Usenet. */
export function createUsenetProvider(
  provider: DebridProviderId,
  apiKey: string,
  deps: { selectFile: EngineApi["selectFile"]; cache?: KVNamespace },
): UsenetProvider | null {
  return provider === "torbox" ? createTorboxUsenet(apiKey, deps) : null;
}

export { DebridError } from "./common.ts";
