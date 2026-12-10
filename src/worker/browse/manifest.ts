/**
 * The addon manifest, built from the frozen catalog registry (src/shared/browse.ts).
 *
 * It never depends on settings (owner rule: no reinstall after a settings change): the same
 * resources, types, catalogs, idPrefixes and behaviorHints for every addon. Settings only
 * change what the catalogs and meta answer. The only inputs are the addon's identity (id,
 * name, recipient), the origin and the year (the "By Year" options).
 *
 * Client rules it follows:
 * - extras are always `extra[]` objects (a plain string makes Nuvio mobile reject the whole
 *   manifest);
 * - home rows have no required extra; Discover-only rows require `genre` WITH options;
 *   search rows require `search`;
 * - `showInHome` is set on every catalog (Nuvio TV reads it).
 */
import { CATALOGS, catalogGenres, type CatalogDef, type CatalogExtra } from "@shared/browse.ts";
import { FSLIB_PREFIX } from "../library/groups.ts";

export const ADDON_VERSION = "0.2.0";

/** ids the stream resource (top-level idPrefixes) and the meta resource accept */
export const ADDON_ID_PREFIXES = [
  "tt",
  "tmdb:",
  "tvdb:",
  "kitsu:",
  "mal:",
  "anilist:",
  FSLIB_PREFIX,
] as const;

export interface ManifestCatalog {
  type: string;
  id: string;
  name: string;
  extra: CatalogExtra[];
  showInHome: boolean;
}

export interface Manifest {
  id: string;
  version: string;
  name: string;
  description: string;
  logo: string;
  resources: (string | { name: string; types: string[]; idPrefixes: string[] })[];
  types: string[];
  idPrefixes: string[];
  catalogs: ManifestCatalog[];
  behaviorHints: { configurable: boolean; configurationRequired: boolean };
}

export function catalogExtras(def: CatalogDef, now: number): CatalogExtra[] {
  const out: CatalogExtra[] = [];
  if (def.placement === "search") out.push({ name: "search", isRequired: true });
  const genres = catalogGenres(def, now);
  if (genres.length > 0) {
    out.push(
      def.placement === "discover"
        ? { name: "genre", isRequired: true, options: [...genres] }
        : { name: "genre", options: [...genres] },
    );
  }
  // the library also filters its own titles by search (not required: it stays a home row)
  if (def.provider === "library") out.push({ name: "search" });
  if (def.paged) out.push({ name: "skip" });
  return out;
}

export function manifestCatalogs(now: number): ManifestCatalog[] {
  return CATALOGS.map((def) => ({
    type: def.type,
    id: def.id,
    name: def.name,
    extra: catalogExtras(def, now),
    showInHome: def.placement === "home",
  }));
}

export function buildManifest(
  addon: { id: string; name: string; recipient: string },
  origin: string,
  now: number,
): Manifest {
  return {
    id: `dev.flarestream.${addon.id.replace(/-/g, "").slice(0, 12)}`,
    version: ADDON_VERSION,
    name: addon.name,
    description: `Private FlareStream addon for ${addon.recipient}: debrid-cached streams, catalogs, search and metadata for movies, series and anime.`,
    logo: `${origin}/favicon.svg`,
    resources: [
      "stream",
      "catalog",
      { name: "meta", types: ["movie", "series"], idPrefixes: [...ADDON_ID_PREFIXES] },
    ],
    // "anime" stays only because existing kitsu stream requests use it; catalogs use movie/series
    types: ["movie", "series", "anime"],
    idPrefixes: [...ADDON_ID_PREFIXES],
    catalogs: manifestCatalogs(now),
    behaviorHints: { configurable: false, configurationRequired: false },
  };
}
