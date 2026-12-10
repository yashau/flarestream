/**
 * Debrid service texts for the UI, all read from the descriptors
 * (src/shared/debrid-providers.ts): a new service needs nothing here.
 */
import {
  DEBRID_PROVIDERS,
  debridDescriptors,
  debridInfo,
  debridNamesWith,
  type DebridProviderId,
} from "@shared/api.ts";

const byId = <T>(pick: (id: DebridProviderId) => T) =>
  Object.fromEntries(DEBRID_PROVIDERS.map((id) => [id, pick(id)])) as Record<DebridProviderId, T>;

export const PROVIDER_LABELS: Record<DebridProviderId, string> = byId((id) => debridInfo(id).name);

/** Whether the service reports cache status (else results show it as unknown). */
export const PROVIDER_REPORTS_CACHE: Record<DebridProviderId, boolean> = byId(
  (id) => debridInfo(id).capabilities.cacheCheck,
);

/** Service picker cards of the add-account dialog. */
export const PROVIDER_CHOICES: Record<DebridProviderId, { title: string; description: string }> =
  byId((id) => ({ title: debridInfo(id).name, description: debridInfo(id).summary }));

/** "TorBox": the services one account of which an owner-chosen number of people can share */
export const SHAREABLE_SERVICES = debridNamesWith((d) => d.maxAddons === null);

/** "TorBox": the services that can start a download when an uncached result is played */
export const DOWNLOADING_SERVICES = debridNamesWith((d) => d.capabilities.uncachedDownloads);

/** "Real-Debrid": the services that never download anything on a click */
export const CACHED_ONLY_SERVICES = debridNamesWith((d) => !d.capabilities.uncachedDownloads);

/** "Real-Debrid": the services that can't report cache status */
export const NO_CACHE_CHECK_SERVICES = debridNamesWith((d) => !d.capabilities.cacheCheck);

/** "TorBox": the services that report cache status */
export const CACHE_CHECK_SERVICES = debridNamesWith((d) => d.capabilities.cacheCheck);

/** "TorBox or Real-Debrid": every service */
export const ALL_SERVICES = debridNamesWith(() => true);

/** "Real-Debrid": the services each key of which serves exactly one person */
export const ONE_PER_KEY_SERVICES = debridNamesWith((d) => d.maxAddons?.fixed === 1);

/** "TorBox / Real-Debrid": the services whose account library is listed */
export const LIBRARY_SERVICES = debridDescriptors()
  .filter((d) => d.capabilities.libraryListing)
  .map((d) => d.name)
  .join(" / ");

/**
 * Where the key is found; with `perKey`, also why one key serves a fixed number of people
 * on a service that has such a limit.
 */
export function keyHelp(id: DebridProviderId, perKey = false): string {
  const info = debridInfo(id);
  return perKey && info.maxAddons ? `${info.key.help} ${info.maxAddons.note}` : info.key.help;
}

/** For a service with a fixed number of people per key: why, and what to do instead. */
export function perKeyNote(id: DebridProviderId): string | null {
  const info = debridInfo(id);
  if (!info.maxAddons) return null;
  const share = SHAREABLE_SERVICES ? `, or share a ${SHAREABLE_SERVICES} account` : "";
  return `${info.maxAddons.note} Give others their own ${info.name} key${share}.`;
}

/** "Raise a TorBox account's limit" (the shareable services), for full-account hints */
const RAISE_LIMIT = `aise a ${SHAREABLE_SERVICES} account's limit on the`;

/** Hint under the account picker, followed by a link to the Debrid accounts page. */
export function raiseLimitHint(noneAvailable: boolean): string {
  return noneAvailable
    ? `Every account is full. Use their own key, or r${RAISE_LIMIT} `
    : `Full accounts can't take more people. R${RAISE_LIMIT} `;
}

/** Hint in addon settings, followed by a link to the Debrid accounts page. */
export const RAISE_LIMIT_SETTINGS_HINT = `Full accounts can't take another person. R${RAISE_LIMIT}`;

const cachedOnlyRest = CACHED_ONLY_SERVICES ? ` ${CACHED_ONLY_SERVICES} stays cached-only.` : "";

/** filter "Cached only" switch */
export const CACHED_ONLY_DESCRIPTION =
  "On: only results the debrid service already has, so everything starts instantly. " +
  `Off on a ${DOWNLOADING_SERVICES} account: uncached results are listed after cached ones, and playing one queues a download on ${DOWNLOADING_SERVICES} that plays when it's ready (up to 5 per person per hour).` +
  cachedOnlyRest;

/** filter "Prepare the next episode" switch */
export const PRECACHE_NEXT_DESCRIPTION =
  "After an episode plays, the debrid service is asked to get the next one ready. Nothing happens when it's already cached or in the same season pack. " +
  `On ${DOWNLOADING_SERVICES} an uncached next episode is queued (it counts toward the 5 downloads per person per hour and needs a free slot)` +
  (CACHED_ONLY_SERVICES ? `; ${CACHED_ONLY_SERVICES} is never asked to download.` : ".");

/** addon stats: what "Downloads queued" counts */
export const QUEUED_HINT = `Uncached, started on ${DOWNLOADING_SERVICES}`;
