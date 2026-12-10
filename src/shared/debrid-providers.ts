/**
 * Debrid services FlareStream can stream through: one descriptor per service, read by the
 * Worker (names, stream-label codes, capacity rules, capability checks) and by the admin UI
 * (account forms, help texts, capability-dependent controls). The Worker side of a service
 * (API calls, health check) is its module in src/worker/debrid/registry.ts.
 *
 * Adding a service: docs/adding-a-debrid-provider.md. Ids are stored in D1
 * (debrid_accounts.provider) and in cache keys: never rename one.
 */

export const DEBRID_PROVIDERS = ["torbox", "realdebrid", "premiumize", "debridlink"] as const;
export type DebridProviderId = (typeof DEBRID_PROVIDERS)[number];

/** the service new-account forms start on */
export const DEFAULT_DEBRID_PROVIDER: DebridProviderId = DEBRID_PROVIDERS[0];

/** What a service's API can do; the Worker and the UI branch on these, never on ids. */
export interface DebridCapabilities {
  /** it can say which hashes are cached before anything is added (else shown as unknown ❓) */
  cacheCheck: boolean;
  /** most hashes per availability request; null without a cache check */
  cacheCheckBatch: number | null;
  /** torrents can be added to the account by magnet */
  addMagnet: boolean;
  /**
   * a click on an uncached result may start a real download on it (when the addon's
   * filters allow uncached results): debrid/uncached.ts, precache-next.ts
   */
  uncachedDownloads: boolean;
  /** the account has a limited number of concurrent (uncached) download slots */
  downloadSlots: boolean;
  /** the account's torrents can be listed (debrid-library source, library catalog) */
  libraryListing: boolean;
  /** torrents FlareStream added can be removed again (library clean-up) */
  libraryCleanup: boolean;
  /** single files of a torrent are selected for download (else the whole torrent is) */
  fileSelection: boolean;
  /** download links take the viewer's IP (nearby CDN node) */
  clientIp: boolean;
  /** the account check reports the plan and its expiry */
  accountInfo: boolean;
}

export interface DebridProviderDescriptor {
  id: DebridProviderId;
  /** display name, e.g. "TorBox" */
  name: string;
  /** code in stream names' tag, e.g. "TB" in "[TB⚡]"; unique, 2-3 capital letters */
  short: string;
  /** one sentence for the add-account service picker */
  summary: string;
  key: {
    /** where the API key is found, e.g. "TorBox: Settings → API key." */
    help: string;
    /** page where the person gets the key */
    url: string;
  };
  /**
   * null: the owner chooses how many people (addons) share one account. Otherwise every
   * key serves exactly `fixed` addons, and `reason` / `note` say why (API error / UI text).
   */
  maxAddons: { fixed: number; reason: string; note: string } | null;
  capabilities: DebridCapabilities;
}

/** Real-Debrid allows one stream at a time, so each of its keys serves exactly one addon. */
export const REALDEBRID_MAX_ADDONS = 1;
export const REALDEBRID_MAX_ADDONS_MESSAGE =
  "Real-Debrid allows one stream at a time, so a Real-Debrid account serves exactly one addon";

/** Premiumize's terms make an account personal: each of its keys serves exactly one addon. */
export const PREMIUMIZE_MAX_ADDONS = 1;
export const PREMIUMIZE_MAX_ADDONS_MESSAGE =
  "Premiumize accounts are personal, so a Premiumize account serves exactly one addon";

export const DEBRID_PROVIDER_INFO: { readonly [K in DebridProviderId]: DebridProviderDescriptor } =
  {
    torbox: {
      id: "torbox",
      name: "TorBox",
      short: "TB",
      summary: "Reports which results are cached. You choose how many people can share it.",
      key: { help: "TorBox: Settings → API key.", url: "https://torbox.app/settings" },
      maxAddons: null,
      capabilities: {
        cacheCheck: true,
        cacheCheckBatch: 500,
        addMagnet: true,
        uncachedDownloads: true,
        downloadSlots: true,
        libraryListing: true,
        libraryCleanup: true,
        fileSelection: false,
        clientIp: true,
        accountInfo: true,
      },
    },
    realdebrid: {
      id: "realdebrid",
      name: "Real-Debrid",
      short: "RD",
      summary:
        "One person per key: Real-Debrid streams to one place at a time. Cache status shows as unknown.",
      key: {
        help: "Real-Debrid: real-debrid.com/apitoken.",
        url: "https://real-debrid.com/apitoken",
      },
      maxAddons: {
        fixed: REALDEBRID_MAX_ADDONS,
        reason: REALDEBRID_MAX_ADDONS_MESSAGE,
        note: "Real-Debrid streams to one place at a time, so each key serves one person.",
      },
      capabilities: {
        cacheCheck: false,
        cacheCheckBatch: null,
        addMagnet: true,
        uncachedDownloads: false,
        downloadSlots: true,
        libraryListing: true,
        libraryCleanup: true,
        fileSelection: true,
        clientIp: false,
        accountInfo: true,
      },
    },
    premiumize: {
      id: "premiumize",
      name: "Premiumize",
      short: "PM",
      summary:
        "One person per key: Premiumize accounts are personal. Reports which results are cached.",
      key: {
        help: "Premiumize: Account → API key.",
        url: "https://www.premiumize.me/account",
      },
      maxAddons: {
        fixed: PREMIUMIZE_MAX_ADDONS,
        reason: PREMIUMIZE_MAX_ADDONS_MESSAGE,
        note: "Premiumize accounts are personal (no sharing of the account or its links), so each key serves one person.",
      },
      capabilities: {
        cacheCheck: true,
        cacheCheckBatch: 100,
        addMagnet: true,
        uncachedDownloads: true,
        downloadSlots: false,
        libraryListing: false,
        libraryCleanup: false,
        fileSelection: false,
        clientIp: false,
        accountInfo: true,
      },
    },
    debridlink: {
      id: "debridlink",
      name: "Debrid-Link",
      short: "DL",
      summary:
        "Cache status shows as unknown until a click checks it. You choose how many people can share it.",
      key: {
        help: "Debrid-Link: Account → API key (debrid-link.com/webapp/apikey).",
        url: "https://debrid-link.com/webapp/apikey",
      },
      maxAddons: null,
      capabilities: {
        cacheCheck: false,
        cacheCheckBatch: null,
        addMagnet: true,
        uncachedDownloads: true,
        downloadSlots: true,
        libraryListing: true,
        libraryCleanup: true,
        fileSelection: false,
        clientIp: true,
        accountInfo: true,
      },
    },
  };

export function debridInfo(id: DebridProviderId): DebridProviderDescriptor {
  return DEBRID_PROVIDER_INFO[id];
}

/** "TorBox" */
export function debridName(id: DebridProviderId): string {
  return DEBRID_PROVIDER_INFO[id].name;
}

/** every descriptor, in DEBRID_PROVIDERS order */
export function debridDescriptors(): DebridProviderDescriptor[] {
  return DEBRID_PROVIDERS.map((id) => DEBRID_PROVIDER_INFO[id]);
}

/** the fixed number of addons each key of this service serves; null = owner-set */
export function fixedMaxAddons(id: DebridProviderId): number | null {
  return DEBRID_PROVIDER_INFO[id].maxAddons?.fixed ?? null;
}

/** whether one account of this service can be shared by an owner-chosen number of people */
export function isShareable(id: DebridProviderId): boolean {
  return DEBRID_PROVIDER_INFO[id].maxAddons === null;
}

/** names of the services with a capability, joined for prose: "TorBox", "A or B", "A, B or C" */
export function debridNamesWith(
  pick: (d: DebridProviderDescriptor) => boolean,
  joiner = "or",
): string {
  const names = debridDescriptors()
    .filter(pick)
    .map((d) => d.name);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} ${joiner} ${names[names.length - 1]}`;
}
