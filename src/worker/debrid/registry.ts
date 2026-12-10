/**
 * Debrid provider registry: provider id → its module (module.ts). The one place that names
 * every service; everything else asks the registry or the descriptor's capabilities.
 * A service listed in DEBRID_PROVIDERS (src/shared/debrid-providers.ts) without a module
 * here fails to type-check; registry.test.ts holds every module to the contract.
 */
import type { DebridProviderDescriptor, DebridProviderId } from "@shared/debrid-providers.ts";
import type { DebridProvider } from "../core/types.ts";
import type { DebridDeps, DebridModule } from "./module.ts";
import { debridLinkModule } from "./debridlink-module.ts";
import { premiumizeModule } from "./premiumize-module.ts";
import { realDebridModule } from "./realdebrid-module.ts";
import { torboxModule } from "./torbox-module.ts";

export const DEBRID_MODULES: { readonly [K in DebridProviderId]: DebridModule } = {
  torbox: torboxModule,
  realdebrid: realDebridModule,
  premiumize: premiumizeModule,
  debridlink: debridLinkModule,
};

export function debridModule(provider: DebridProviderId): DebridModule {
  return DEBRID_MODULES[provider];
}

export function debridCapabilities(
  provider: DebridProviderId,
): DebridProviderDescriptor["capabilities"] {
  return DEBRID_MODULES[provider].descriptor.capabilities;
}

export function createDebridProvider(
  provider: DebridProviderId,
  apiKey: string,
  deps: DebridDeps,
): DebridProvider {
  return debridModule(provider).create(apiKey, deps);
}

/** every host a registered module calls (diagnostics) */
export function debridHosts(): string[] {
  return [...new Set(Object.values(DEBRID_MODULES).flatMap((m) => m.health.hosts))];
}
