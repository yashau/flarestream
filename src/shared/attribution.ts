/**
 * Attribution that metadata providers require us to show to the people who use the data.
 * Shared by the Worker (links on every meta page FlareStream builds) and the admin UI footer.
 *
 * - TheTVDB (thetvdb.com/api-information): unless TheTVDB approves otherwise, attribution with a
 *   direct link to TheTVDB.com must be shown to end users viewing metadata from its API.
 * - TMDB (themoviedb.org/api-terms-of-use, section 3): the TMDB logo, less prominent than our
 *   own marks, and a prominent notice that the product uses TMDB but is not endorsed by it.
 *
 * The logos are hotlinked from the providers' own sites, never copied into the repo.
 */

export const TVDB_ATTRIBUTION = {
  name: "TheTVDB",
  /** link name on meta pages (short: clients show it as a chip) */
  linkName: "Metadata provided by TheTVDB",
  /** TheTVDB's sample attribution text */
  text: "Metadata provided by TheTVDB. Please consider adding missing information or subscribing.",
  url: "https://thetvdb.com",
  subscribeUrl: "https://thetvdb.com/subscribe",
  logo: "https://thetvdb.com/images/attribution/logo1.png",
} as const;

export const TMDB_ATTRIBUTION = {
  name: "TMDB",
  /** TMDB's required notice (API terms of use, section 3); also the link name on meta pages */
  text: "This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.",
  url: "https://www.themoviedb.org",
  logo: "https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg",
} as const;

/** fanart.tv: tell users about fanart.tv and the images used (only on metas showing its art) */
export const FANART_ATTRIBUTION = {
  name: "fanart.tv",
  linkName: "Artwork from fanart.tv",
  url: "https://fanart.tv",
} as const;

/** category of the attribution links on meta pages */
export const ATTRIBUTION_CATEGORY = "Attribution";
