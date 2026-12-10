export interface IntegrationInfo {
  key: "tmdb" | "tvdb" | "imdb" | "mal" | "fanart" | "mdblist";
  name: string;
  purpose: string;
  /** Worker secrets that configure it (see cloudflare.config.ts). */
  secrets: string[];
  /** Works without any key. */
  keyless: boolean;
}

export const INTEGRATIONS: IntegrationInfo[] = [
  {
    key: "tmdb",
    name: "TMDB",
    purpose: "Titles, years and id mapping for movies and series.",
    secrets: ["TMDB_API_KEY"],
    keyless: false,
  },
  {
    key: "tvdb",
    name: "TVDB",
    purpose: "Episode numbering and ids for series.",
    secrets: ["TVDB_API_KEY", "TVDB_PIN (empty string if your key has no PIN)"],
    keyless: false,
  },
  {
    key: "imdb",
    name: "IMDb",
    purpose: "Resolves IMDb ids (tt…) to titles.",
    secrets: [],
    keyless: true,
  },
  {
    key: "mal",
    name: "MyAnimeList",
    purpose: "Anime catalogs (optional: a keyless source is used without it).",
    secrets: ["MAL_CLIENT_ID (empty string if unused)"],
    keyless: false,
  },
  {
    key: "fanart",
    name: "fanart.tv",
    purpose: "Logos and backgrounds (optional: TMDB artwork is used without it).",
    secrets: ["FANART_API_KEY (empty string if unused)"],
    keyless: false,
  },
  {
    key: "mdblist",
    name: "MDBList",
    purpose: "List slots bound to MDBList lists, and the ratings line (optional).",
    secrets: ["MDBLIST_API_KEY (empty string if unused)"],
    keyless: false,
  },
];
