import type { DebridProviderId } from "@shared/api.ts";

export const PROVIDER_LABELS: Record<DebridProviderId, string> = {
  torbox: "TorBox",
  realdebrid: "Real-Debrid",
};

/** Real-Debrid removed its instant-availability API, so cache status is unknown for it. */
export const PROVIDER_REPORTS_CACHE: Record<DebridProviderId, boolean> = {
  torbox: true,
  realdebrid: false,
};
