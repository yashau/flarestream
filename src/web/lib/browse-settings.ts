/**
 * Pure helpers for the "Catalogs & metadata" editor: catalog grouping, switches, key notes,
 * list slots and the template summary. The settings live in FilterProfile.browse
 * (src/shared/browse.ts); absent values mean the registry defaults.
 */
import {
  BROWSE_DEFAULTS,
  CATALOGS,
  catalogEnabled,
  catalogKey,
  LIBRARY_CATALOG_ID,
  LIST_SOURCES,
  resolveBrowse,
  type BrowseSecret,
  type BrowseSettings,
  type BrowseType,
  type CatalogDef,
  type ListSlot,
  type ListSource,
  type RatingSource,
} from "@shared/browse.ts";
import type { ParsedListRef } from "@shared/list-refs.ts";

export const CATALOG_GROUPS = [
  { key: "home", title: "Home rows", description: "Rows on the home board." },
  { key: "anime", title: "Anime", description: "Anime rows on the home board." },
  {
    key: "discover",
    title: "Discover",
    description: "Only in Discover, where the person picks an option (a genre, a year…).",
  },
  { key: "search", title: "Search", description: "Results shown when the person searches." },
  { key: "library", title: "Library", description: "The addon's own debrid downloads." },
] as const;
export type CatalogGroupKey = (typeof CATALOG_GROUPS)[number]["key"];

export function groupOf(def: CatalogDef): CatalogGroupKey {
  if (def.provider === "library") return "library";
  if (def.placement === "discover") return "discover";
  if (def.placement === "search") return "search";
  return def.provider === "anime" ? "anime" : "home";
}

/** One editor row: a catalog id with its movie and/or series entries (manifest order). */
export interface CatalogRow {
  id: string;
  group: CatalogGroupKey;
  defs: CatalogDef[];
}

/** Every catalog except the list slots (edited in their own card), by group. */
export function catalogRows(): Record<CatalogGroupKey, CatalogRow[]> {
  const out: Record<CatalogGroupKey, CatalogRow[]> = {
    home: [],
    anime: [],
    discover: [],
    search: [],
    library: [],
  };
  for (const def of CATALOGS) {
    if (def.slot !== undefined) continue;
    const group = groupOf(def);
    const row = out[group].find((r) => r.id === def.id);
    if (row) row.defs.push(def);
    else out[group].push({ id: def.id, group, defs: [def] });
  }
  return out;
}

/** "Trending Movies / Trending Series", or one name when both types share it. */
export function rowTitle(row: CatalogRow): string {
  return [...new Set(row.defs.map((d) => d.name))].join(" / ");
}

export const TYPE_LABEL: Record<BrowseType, string> = { movie: "Movies", series: "Series" };

export function isCatalogOn(browse: BrowseSettings | undefined, def: CatalogDef): boolean {
  return catalogEnabled(resolveBrowse(browse), def);
}

/** Switches one catalog; a value equal to the registry default is dropped. */
export function setCatalog(
  browse: BrowseSettings | undefined,
  def: CatalogDef,
  on: boolean,
): BrowseSettings {
  const catalogs = { ...browse?.catalogs };
  const key = catalogKey(def.type, def.id);
  if (on === def.defaultOn) delete catalogs[key];
  else catalogs[key] = on;
  const next: BrowseSettings = { ...browse, catalogs };
  if (Object.keys(catalogs).length === 0) delete next.catalogs;
  return next;
}

/** Instance key presence, from /api/instance (absent while loading: assume present). */
export interface KeyPresence {
  tmdb: boolean;
  mal: boolean;
  fanart: boolean;
  mdblist: boolean;
}

export const ALL_KEYS: KeyPresence = { tmdb: true, mal: true, fanart: true, mdblist: true };

const SECRET_INFO: Record<BrowseSecret, { key: keyof KeyPresence; label: string }> = {
  TMDB_API_KEY: { key: "tmdb", label: "TMDB" },
  MAL_CLIENT_ID: { key: "mal", label: "MAL" },
  MDBLIST_API_KEY: { key: "mdblist", label: "MDBList" },
};

export interface KeyNote {
  /** "needs": always empty without the key; "better": works, improved by the key */
  kind: "needs" | "better";
  text: string;
}

/** What a missing instance key means for a row (null: nothing missing). */
export function keyNote(defs: readonly CatalogDef[], keys: KeyPresence): KeyNote | null {
  const requires = defs.find((d) => d.requires)?.requires;
  if (requires && !keys[SECRET_INFO[requires].key]) {
    return { kind: "needs", text: `Needs ${SECRET_INFO[requires].label} key` };
  }
  const improved = defs.find((d) => d.improvedBy)?.improvedBy;
  if (improved && !keys[SECRET_INFO[improved].key]) {
    return { kind: "better", text: `Better with ${SECRET_INFO[improved].label} key` };
  }
  return null;
}

// ----- list slots -----

export function slotOf(
  browse: BrowseSettings | undefined,
  type: BrowseType,
  slot: number,
): ListSlot | undefined {
  return browse?.slots?.find((s) => s.type === type && s.slot === slot);
}

/** Binds (or, with null, unbinds) one slot; the slots stay ordered by type then number. */
export function setSlot(
  browse: BrowseSettings | undefined,
  type: BrowseType,
  slot: number,
  binding: Omit<ListSlot, "type" | "slot"> | null,
): BrowseSettings {
  const rest = (browse?.slots ?? []).filter((s) => !(s.type === type && s.slot === slot));
  const slots = binding ? [...rest, { ...binding, type, slot }] : rest;
  slots.sort((a, b) => a.type.localeCompare(b.type) || a.slot - b.slot);
  const next: BrowseSettings = { ...browse, slots };
  if (slots.length === 0) delete next.slots;
  return next;
}

/** The short stored form of a parsed reference (a pasted link becomes its id). */
export function canonicalRef(ref: ParsedListRef): string {
  switch (ref.source) {
    case "mdblist":
      return ref.list;
    case "tmdb-list":
    case "tmdb-collection":
      return String(ref.id);
    case "tmdb-discover":
      return new URLSearchParams(ref.params).toString();
  }
}

/** The sources a slot of `type` may use (TMDB collections hold movies only). */
export const slotSources = (type: BrowseType): readonly ListSource[] =>
  LIST_SOURCES.filter((s) => type === "movie" || s !== "tmdb-collection");

/** Why a preview came back empty without asking the provider (BrowsePreviewResult.skipped). */
export const PREVIEW_SKIP_TEXT: Record<string, string> = {
  "search required": "Type something to search for.",
  "genre required": "Pick an option: this row only shows in Discover.",
  "unknown genre": "That option is not one this row offers.",
  disabled: "Switched off, so the row is hidden. (A list slot is off until a list is bound.)",
  "key missing": "The instance lacks the key this row needs, so the row stays hidden.",
  library: "The debrid library lists the addon's finished downloads; open it in Stremio or Nuvio.",
  "no provider": "Not available yet: this row stays hidden until a FlareStream update fills it.",
};

// ----- options -----

/**
 * Countries TMDB has streaming-service and release data for (ISO 3166-1 alpha-2). Names come
 * from the browser (Intl.DisplayNames), sorted by name.
 */
export const REGION_CODES = [
  "AD",
  "AE",
  "AG",
  "AL",
  "AO",
  "AR",
  "AT",
  "AU",
  "AZ",
  "BA",
  "BB",
  "BE",
  "BF",
  "BG",
  "BH",
  "BM",
  "BO",
  "BR",
  "BS",
  "BY",
  "BZ",
  "CA",
  "CH",
  "CI",
  "CL",
  "CM",
  "CO",
  "CR",
  "CU",
  "CV",
  "CY",
  "CZ",
  "DE",
  "DK",
  "DO",
  "DZ",
  "EC",
  "EE",
  "EG",
  "ES",
  "FI",
  "FJ",
  "FR",
  "GB",
  "GF",
  "GH",
  "GI",
  "GQ",
  "GR",
  "GT",
  "GY",
  "HK",
  "HN",
  "HR",
  "HU",
  "ID",
  "IE",
  "IL",
  "IN",
  "IQ",
  "IS",
  "IT",
  "JM",
  "JO",
  "JP",
  "KE",
  "KR",
  "KW",
  "LB",
  "LC",
  "LI",
  "LK",
  "LT",
  "LU",
  "LV",
  "LY",
  "MA",
  "MC",
  "MD",
  "ME",
  "MG",
  "MK",
  "ML",
  "MT",
  "MU",
  "MV",
  "MW",
  "MX",
  "MY",
  "MZ",
  "NE",
  "NG",
  "NI",
  "NL",
  "NO",
  "NZ",
  "OM",
  "PA",
  "PE",
  "PF",
  "PG",
  "PH",
  "PK",
  "PL",
  "PS",
  "PT",
  "PY",
  "QA",
  "RO",
  "RS",
  "RU",
  "SA",
  "SC",
  "SE",
  "SG",
  "SI",
  "SK",
  "SM",
  "SN",
  "SV",
  "TC",
  "TD",
  "TH",
  "TN",
  "TR",
  "TT",
  "TW",
  "TZ",
  "UA",
  "UG",
  "US",
  "UY",
  "VA",
  "VE",
  "XK",
  "YE",
  "ZA",
  "ZM",
  "ZW",
] as const;

/** Country name of a code ("GB" → "United Kingdom"); the code itself when unknown. */
export function regionName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region", fallback: "none" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** code → name, sorted by name. */
export const REGIONS: Record<string, string> = Object.fromEntries(
  REGION_CODES.map((c): [string, string] => [c, regionName(c)]).sort((a, b) =>
    a[1].localeCompare(b[1]),
  ),
);

export const LANGUAGES: Record<string, string> = {
  "en-US": "English (US)",
  "en-GB": "English (UK)",
  "de-DE": "German",
  "fr-FR": "French",
  "es-ES": "Spanish (Spain)",
  "es-MX": "Spanish (Latin America)",
  "it-IT": "Italian",
  "pt-BR": "Portuguese (Brazil)",
  "pt-PT": "Portuguese (Portugal)",
  "nl-NL": "Dutch",
  "sv-SE": "Swedish",
  "da-DK": "Danish",
  "no-NO": "Norwegian",
  "fi-FI": "Finnish",
  "pl-PL": "Polish",
  "ru-RU": "Russian",
  "tr-TR": "Turkish",
  "ar-SA": "Arabic",
  "hi-IN": "Hindi",
  "ja-JP": "Japanese",
  "ko-KR": "Korean",
  "zh-CN": "Chinese (Simplified)",
  "zh-TW": "Chinese (Traditional)",
  "th-TH": "Thai",
  "id-ID": "Indonesian",
};

export const RATING_LABELS: Record<RatingSource, string> = {
  imdb: "IMDb",
  tomatoes: "Rotten Tomatoes",
  audience: "RT audience",
  metacritic: "Metacritic",
  letterboxd: "Letterboxd",
  tmdb: "TMDB",
  trakt: "Trakt",
  rogerebert: "Roger Ebert",
  mal: "MyAnimeList",
};

/** Options of a select, keeping a saved value that is not in the list. */
export function withCurrent(options: Record<string, string>, current: string): [string, string][] {
  const entries = Object.entries(options);
  return current in options ? entries : [[current, current], ...entries];
}

// ----- summary -----

/** Short facts about non-default browse settings, for template cards and pickers. */
export function summarizeBrowse(browse: BrowseSettings | undefined): string[] {
  if (!browse) return [];
  const b = resolveBrowse(browse);
  const d = BROWSE_DEFAULTS;
  const parts: string[] = [];
  const off = CATALOGS.filter(
    (c) => c.slot === undefined && c.id !== LIBRARY_CATALOG_ID && c.defaultOn,
  ).filter((c) => !catalogEnabled(b, c)).length;
  if (off > 0) parts.push(off === 1 ? "1 catalog off" : `${off} catalogs off`);
  const lists = b.slots.length;
  if (lists > 0) parts.push(lists === 1 ? "1 list" : `${lists} lists`);
  if (b.region !== d.region) parts.push(`Region: ${regionName(b.region)}`);
  if (b.language !== d.language) parts.push(`Titles in ${LANGUAGES[b.language] ?? b.language}`);
  if (b.maxCertification) parts.push(`Up to ${b.maxCertification}`);
  if (b.includeAdult) parts.push("Adult titles");
  if (b.hideUnreleased) parts.push("Catalogs hide unreleased");
  if (!b.meta) parts.push("Cinemeta details");
  if (!b.ratingsLine) parts.push("No ratings line");
  else if (b.ratingSources.join() !== d.ratingSources.join()) {
    parts.push(
      b.ratingSources.length === 0
        ? "No ratings line"
        : `Ratings: ${b.ratingSources.map((s) => RATING_LABELS[s]).join(", ")}`,
    );
  }
  return parts;
}
