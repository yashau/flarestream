/**
 * Torrent sources configured for the whole instance (admin API /api/sources).
 *
 * Adding a kind: append it to SOURCE_KINDS, give it a config schema in SOURCE_CONFIG_SCHEMAS
 * and a row in SOURCE_KIND_INFO (TypeScript insists on both), then register its factory in
 * src/worker/sources/registry.ts. Extend additively; parallel work depends on these shapes.
 */
import { z } from "zod";

export const SOURCE_KINDS = [
  "torznab",
  "stremio-addon",
  "debrid-library",
  "learned",
  "zilean",
  "torbox-search",
  "dmm",
  "seadex",
  "yts",
  "eztv",
  "knaben",
  "torrents-csv",
  "rutor",
  "comando",
  "animetosho",
  "nekobt",
  "tokyotosho",
  "torrent-db",
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** per-source search timeout bounds (ms); the whole search also has an overall budget */
export const SOURCE_TIMEOUT_MIN_MS = 1_000;
export const SOURCE_TIMEOUT_MAX_MS = 15_000;
export const SOURCE_TIMEOUT_DEFAULT_MS = 8_000;
/** a show's whole list from the shared torrent database can be ~10 MB */
export const TORRENT_DB_TIMEOUT_DEFAULT_MS = SOURCE_TIMEOUT_MAX_MS;

const httpUrl = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((u) => /^https?:\/\//i.test(u), "must be an http(s) URL");
/** optional fields carry their description on the optional wrapper (what the UI reads) */
const timeoutMs = z
  .number()
  .int()
  .min(SOURCE_TIMEOUT_MIN_MS)
  .max(SOURCE_TIMEOUT_MAX_MS)
  .optional()
  .describe("Timeout in milliseconds (default 8000)");
/** Newznab/Torznab category ids, e.g. 2000 (movies), 5000 (TV) */
const categories = z
  .array(z.number().int().min(0).max(999_999))
  .max(50)
  .optional()
  .describe("Category ids to search, e.g. 2000 (movies) and 5000 (TV); empty = all");

/**
 * Config stored in D1 as JSON (never secret: secrets go in the encrypted `secret`).
 * Every field carries a `.describe()` text: the admin UI builds its forms from them.
 */
export const SOURCE_CONFIG_SCHEMAS = {
  /** any Torznab endpoint (url = the endpoint, e.g. …/api/v2.0/indexers/all/results/torznab) */
  torznab: z.object({
    url: httpUrl.describe("Torznab endpoint URL (the feed URL your indexer app shows)"),
    categories,
    timeoutMs,
  }),
  /**
   * any Stremio stream addon. Its URL often carries private configuration, so the URL
   * itself is the secret (manifest URL or base URL); the config holds no URL.
   */
  "stremio-addon": z.object({ timeoutMs }),
  /** the playing addon's own debrid account library (TorBox / Real-Debrid); no settings */
  "debrid-library": z.object({ timeoutMs }),
  /** our own database of hashes learned from earlier searches and plays (built in) */
  learned: z.object({}),
  /** a self-hosted Zilean instance (url = its base URL; secret = optional API key) */
  zilean: z.object({
    url: httpUrl.describe("Zilean URL, e.g. https://zilean.example.com"),
    timeoutMs,
  }),
  /**
   * TorBox's search API. Uses the playing addon's TorBox key; the secret (optional) is a
   * fallback key for addons on another debrid service.
   */
  "torbox-search": z.object({
    checkCache: z
      .boolean()
      .optional()
      .describe("Ask TorBox to mark results it has cached (default on)"),
    timeoutMs,
  }),
  /** Debrid Media Manager hash lists, imported into D1 by the scheduled job; no settings */
  dmm: z.object({}),
  /** SeaDex best-release lists by AniList id (url default SEADEX_DEFAULT_URL) */
  seadex: z.object({
    url: httpUrl.optional().describe("SeaDex URL (default https://seadex.moe)"),
    timeoutMs,
  }),
  /** YTS films through its JSON list API, by IMDb id (url default YTS_DEFAULT_URL) */
  yts: z.object({
    url: httpUrl
      .optional()
      .describe("YTS API URL or a mirror (default https://movies-api.accel.li)"),
    timeoutMs,
  }),
  /** EZTV TV episodes through its JSON API, by IMDb id (url default EZTV_DEFAULT_URL) */
  eztv: z.object({
    url: httpUrl.optional().describe("EZTV URL or a mirror (default https://eztvx.to)"),
    timeoutMs,
  }),
  /** Knaben's JSON search API, an index of public trackers (url default KNABEN_DEFAULT_URL) */
  knaben: z.object({
    url: httpUrl.optional().describe("Knaben API URL (default https://api.knaben.org/v1)"),
    timeoutMs,
  }),
  /** Torrents-CSV's open database search (url default TORRENTS_CSV_DEFAULT_URL) */
  "torrents-csv": z.object({
    url: httpUrl
      .optional()
      .describe("Torrents-CSV URL or a mirror (default https://torrents-csv.com)"),
    timeoutMs,
  }),
  /** Rutor (Russian) HTML search by Russian and English title (url default RUTOR_DEFAULT_URL) */
  rutor: z.object({
    url: httpUrl.optional().describe("Rutor URL or a mirror (default https://rutor.info)"),
    timeoutMs,
  }),
  /** Comando (Brazilian Portuguese) WordPress API search (url default COMANDO_DEFAULT_URL) */
  comando: z.object({
    url: httpUrl
      .optional()
      .describe("Comando URL; the domain changes often (default https://comando1.com)"),
    timeoutMs,
  }),
  /** AnimeTosho JSON feed: by AniDB id, else by title (url default ANIMETOSHO_DEFAULT_URL) */
  animetosho: z.object({
    url: httpUrl.optional().describe("AnimeTosho feed URL (default https://feed.animetosho.net)"),
    timeoutMs,
  }),
  /** nekoBT JSON search API (url default NEKOBT_DEFAULT_URL) */
  nekobt: z.object({
    url: httpUrl.optional().describe("nekoBT URL (default https://nekobt.to)"),
    timeoutMs,
  }),
  /**
   * TokyoTosho RSS search (url default TOKYOTOSHO_DEFAULT_URL); categories: TokyoTosho
   * category ids, default TOKYOTOSHO_DEFAULT_CATEGORIES (1 anime, 11 batch).
   */
  tokyotosho: z.object({
    url: httpUrl.optional().describe("TokyoTosho URL (default https://www.tokyotosho.info)"),
    categories: z
      .array(z.number().int().min(1).max(99))
      .min(1)
      .max(10)
      .optional()
      .describe("TokyoTosho categories, e.g. 1 (anime), 11 (batch), 7 (raws); default 1 and 11"),
    timeoutMs,
  }),
  /** a shared torrent hash database server, looked up by IMDb id (url required, no default) */
  "torrent-db": z.object({
    url: httpUrl.describe("Torrent database server URL, e.g. https://hashdb.example.com"),
    timeoutMs: timeoutMs
      .unwrap()
      .optional()
      .describe(`Timeout in milliseconds (default ${TORRENT_DB_TIMEOUT_DEFAULT_MS})`),
  }),
} satisfies Record<SourceKind, z.ZodType>;

/** releases.moe, the former host, redirects here */
export const SEADEX_DEFAULT_URL = "https://seadex.moe";
/** the API base the YTS API page documents (the yts.* site domains redirect around) */
export const YTS_DEFAULT_URL = "https://movies-api.accel.li";
/** the host the EZTV API page documents (eztv.re redirects here) */
export const EZTV_DEFAULT_URL = "https://eztvx.to";
/** the endpoint Knaben's API page documents (searches are POSTed to it) */
export const KNABEN_DEFAULT_URL = "https://api.knaben.org/v1";
/** the site; its search API is {url}/service/search */
export const TORRENTS_CSV_DEFAULT_URL = "https://torrents-csv.com";
/** rutor.is serves the same site */
export const RUTOR_DEFAULT_URL = "https://rutor.info";
/** comando.to redirects here (checked 2026-12-10); older domains are seized or challenged */
export const COMANDO_DEFAULT_URL = "https://comando1.com";
/** the feed host (feed.animetosho.org does not resolve) */
export const ANIMETOSHO_DEFAULT_URL = "https://feed.animetosho.net";
/** the site; its search API is {url}/api/v1/torrents/search */
export const NEKOBT_DEFAULT_URL = "https://nekobt.to";
/** the site; its RSS search is {url}/rss.php */
export const TOKYOTOSHO_DEFAULT_URL = "https://www.tokyotosho.info";
/** TokyoTosho categories searched by default: 1 anime, 11 batch */
export const TOKYOTOSHO_DEFAULT_CATEGORIES: readonly number[] = [1, 11];

/** kinds whose default timeout differs from SOURCE_TIMEOUT_DEFAULT_MS */
export const SOURCE_TIMEOUT_DEFAULTS: Partial<Record<SourceKind, number>> = {
  "torrent-db": TORRENT_DB_TIMEOUT_DEFAULT_MS,
};

/** a source's timeout when its config sets none */
export function defaultSourceTimeoutMs(kind: SourceKind): number {
  return SOURCE_TIMEOUT_DEFAULTS[kind] ?? SOURCE_TIMEOUT_DEFAULT_MS;
}

export type SourceConfigOf<K extends SourceKind> = z.infer<(typeof SOURCE_CONFIG_SCHEMAS)[K]>;
export type SourceConfig = SourceConfigOf<SourceKind>;

export interface SourceKindInfo {
  label: string;
  /** one plain-English line for the admin UI */
  description: string;
  /** whether the encrypted secret is unused, optional or required */
  secret: "none" | "optional" | "required";
  /** form label for the secret field, e.g. "API key" or "Addon URL" */
  secretLabel: string;
  /** false: built in, cannot be created / edited through the API */
  creatable: boolean;
}

export const SOURCE_KIND_INFO: Record<SourceKind, SourceKindInfo> = {
  torznab: {
    label: "Torznab",
    description: "Searches any Torznab feed, such as a Jackett indexer or an indexer app's feed.",
    secret: "optional",
    secretLabel: "API key",
    creatable: true,
  },
  "stremio-addon": {
    label: "Stremio addon",
    description:
      "Takes torrent streams from another Stremio addon. Public addons may rate-limit or block Cloudflare.",
    secret: "required",
    secretLabel: "Addon URL (manifest or base)",
    creatable: true,
  },
  "debrid-library": {
    label: "Debrid library",
    description:
      "What is already in the playing addon's own debrid account; always on, and listed first.",
    secret: "none",
    secretLabel: "",
    creatable: false,
  },
  learned: {
    label: "Learned hashes",
    description: "Releases this instance found in earlier searches and plays; always on.",
    secret: "none",
    secretLabel: "",
    creatable: false,
  },
  zilean: {
    label: "Zilean",
    description: "Searches your own Zilean instance.",
    secret: "optional",
    secretLabel: "API key",
    creatable: true,
  },
  "torbox-search": {
    label: "TorBox search",
    description: "Searches TorBox's torrent index with the addon's TorBox key (paid TorBox plan).",
    secret: "optional",
    secretLabel: "TorBox API key (when the addon's account isn't TorBox)",
    creatable: true,
  },
  dmm: {
    label: "DMM hash lists",
    description:
      "Searches Debrid Media Manager's shared hash lists, imported into the database every 15 minutes.",
    secret: "none",
    secretLabel: "",
    creatable: true,
  },
  seadex: {
    label: "SeaDex (best anime releases)",
    description:
      "Offers SeaDex's recommended public releases of an anime and ranks their groups first.",
    secret: "none",
    secretLabel: "",
    creatable: true,
  },
  yts: {
    label: "YTS (films)",
    description:
      "Searches YTS films by IMDb id; no account. A public site that may block Cloudflare IP addresses.",
    secret: "none",
    secretLabel: "",
    creatable: true,
  },
  eztv: {
    label: "EZTV (TV)",
    description:
      "Searches EZTV TV episodes and season packs by IMDb id; no account. A public site that may block Cloudflare IP addresses.",
    secret: "none",
    secretLabel: "",
    creatable: true,
  },
  knaben: {
    label: "Knaben",
    description:
      "Searches Knaben, an index of public trackers (The Pirate Bay, 1337x, YTS, RuTracker, Nyaa and more), by title; no account. A public site that may block Cloudflare IP addresses.",
    secret: "none",
    secretLabel: "",
    creatable: true,
  },
  rutor: {
    label: "Rutor (Russian)",
    description:
      "Searches Rutor for films and TV, mostly with Russian audio, by Russian and English title; no account. A public site that may block Cloudflare IP addresses.",
    secret: "none",
    secretLabel: "",
    creatable: true,
  },
  "torrents-csv": {
    label: "Torrents-CSV",
    description:
      "Searches Torrents-CSV, an open database of seeded public torrents, by title; no account. A public site that may block Cloudflare IP addresses.",
    secret: "none",
    secretLabel: "",
    creatable: true,
  },
  comando: {
    label: "Comando (Brazilian Portuguese)",
    description:
      "Searches Comando for Brazilian Portuguese dubbed films and TV by title; no account. A public site that may block Cloudflare IP addresses; its domain changes often.",
    secret: "none",
    secretLabel: "",
    creatable: true,
  },
  animetosho: {
    label: "AnimeTosho (anime)",
    description:
      "Searches AnimeTosho, which mirrors Nyaa, nekoBT and TokyoTosho, by AniDB id or title; no account. A public site that may block Cloudflare IP addresses.",
    secret: "none",
    secretLabel: "",
    creatable: true,
  },
  nekobt: {
    label: "nekoBT (anime)",
    description:
      "Searches nekoBT anime torrents by title, then by the show it recognises; no account. A public site that may block Cloudflare IP addresses.",
    secret: "none",
    secretLabel: "",
    creatable: true,
  },
  tokyotosho: {
    label: "TokyoTosho (anime)",
    description:
      "Searches TokyoTosho's RSS feed for anime by title and episode number (no seeder counts); no account. A public site that may block Cloudflare IP addresses.",
    secret: "none",
    secretLabel: "",
    creatable: true,
  },
  "torrent-db": {
    label: "Shared torrent database",
    description:
      "A public server that collects torrent hashes seen by other addon instances; looked up by IMDb id. Third-party service: may change or disappear.",
    secret: "none",
    secretLabel: "",
    creatable: true,
  },
};

const sourceName = z.string().trim().min(1).max(60);
/** write-only; absent on PATCH = keep, null = clear */
const secretField = z.string().trim().min(1).max(4096).nullable();

/** POST /api/sources */
export const sourceInputSchema = z
  .object({
    kind: z.enum(SOURCE_KINDS),
    name: sourceName,
    enabled: z.boolean().default(true),
    /** list order (lower first); default: after the last */
    position: z.number().int().min(0).max(10_000).optional(),
    config: z.record(z.string(), z.unknown()).default({}),
    secret: secretField.optional(),
  })
  .superRefine((v, ctx) => {
    const info = SOURCE_KIND_INFO[v.kind];
    if (!info.creatable) {
      ctx.addIssue({ code: "custom", path: ["kind"], message: `${info.label} is built in` });
      return;
    }
    const parsed = SOURCE_CONFIG_SCHEMAS[v.kind].safeParse(v.config);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({ code: "custom", path: ["config", ...issue.path], message: issue.message });
      }
    }
    if (info.secret === "required" && !v.secret) {
      ctx.addIssue({
        code: "custom",
        path: ["secret"],
        message: `${info.secretLabel} is required`,
      });
    }
    if (info.secret === "none" && v.secret) {
      ctx.addIssue({ code: "custom", path: ["secret"], message: "this kind takes no secret" });
    }
  });
export type SourceInput = z.input<typeof sourceInputSchema>;

/** PATCH /api/sources/:id (kind cannot change; config is replaced as a whole and re-validated) */
export const sourcePatchSchema = z
  .object({
    name: sourceName,
    enabled: z.boolean(),
    position: z.number().int().min(0).max(10_000),
    config: z.record(z.string(), z.unknown()),
    secret: secretField,
  })
  .partial();
export type SourcePatch = z.infer<typeof sourcePatchSchema>;

export interface Source {
  /** uuid for stored sources; "builtin:learned" / "builtin:debrid-library" for the implicit ones */
  id: string;
  kind: SourceKind;
  name: string;
  enabled: boolean;
  position: number;
  config: Record<string, unknown>;
  /** recognition hint for the secret (last 4 chars; host for URL secrets); never the secret */
  keyHint: string | null;
  hasSecret: boolean;
  /** "db": editable; "builtin": always on */
  origin: "db" | "builtin";
  readOnly: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  /** the most recent POST /api/sources/:id/test, when there was one */
  lastTest: SourceLastTest | null;
}

export type SourceLastTest = SourceTestResult & { at: string };

/** POST /api/sources/:id/test — one sample search */
export interface SourceTestResult {
  ok: boolean;
  /** results returned by the sample search */
  results: number;
  /** of those, with a known info hash */
  withHash: number;
  latencyMs: number;
  /** redacted error message when the search failed */
  error: string | null;
  /** a few result titles */
  sample: string[];
}

/** id of the implicit learned source */
export const LEARNED_SOURCE_ID = "builtin:learned";

/** id of the implicit debrid library source (the playing addon's own account) */
export const LIBRARY_SOURCE_ID = "builtin:debrid-library";
