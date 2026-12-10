export interface IntegrationInfo {
  key: "tmdb" | "tvdb" | "imdb" | "prowlarr";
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
    key: "prowlarr",
    name: "Prowlarr",
    purpose: "Searches your indexers for releases.",
    secrets: ["PROWLARR_URL", "PROWLARR_API_KEY"],
    keyless: false,
  },
];
