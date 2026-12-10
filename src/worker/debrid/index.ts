import type { DebridProviderId } from "@shared/api.ts";
import type { DebridProvider, EngineApi } from "../core/types.ts";
import { createRealDebridProvider } from "./realdebrid.ts";
import { createTorboxProvider } from "./torbox.ts";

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

export { DebridError } from "./common.ts";
