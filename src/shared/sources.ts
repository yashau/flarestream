/**
 * Torrent sources configured for the whole instance (admin API /api/sources).
 *
 * Adding a kind: append it to SOURCE_KINDS, give it a config schema in SOURCE_CONFIG_SCHEMAS
 * and a row in SOURCE_KIND_INFO (TypeScript insists on both), then register its factory in
 * src/worker/sources/registry.ts. Extend additively; parallel work depends on these shapes.
 */
import { z } from "zod";

export const SOURCE_KINDS = [
  "prowlarr",
  "torznab",
  "stremio-addon",
  "debrid-library",
  "learned",
  "nyaa",
  "seadex",
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** per-source search timeout bounds (ms); the whole search also has an overall budget */
export const SOURCE_TIMEOUT_MIN_MS = 1_000;
export const SOURCE_TIMEOUT_MAX_MS = 15_000;
export const SOURCE_TIMEOUT_DEFAULT_MS = 8_000;

const httpUrl = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((u) => /^https?:\/\//i.test(u), "must be an http(s) URL");
const timeoutMs = z.number().int().min(SOURCE_TIMEOUT_MIN_MS).max(SOURCE_TIMEOUT_MAX_MS);
/** Newznab/Torznab category ids, e.g. 2000 (movies), 5000 (TV) */
const categories = z.array(z.number().int().min(0).max(999_999)).max(50);

/** Config stored in D1 as JSON (never secret: secrets go in the encrypted `secret`). */
export const SOURCE_CONFIG_SCHEMAS = {
  /** Prowlarr's own search API (url = Prowlarr base URL; secret = API key) */
  prowlarr: z.object({ url: httpUrl, timeoutMs: timeoutMs.optional() }),
  /** any Torznab endpoint (url = the endpoint, e.g. …/api/v2.0/indexers/all/results/torznab) */
  torznab: z.object({
    url: httpUrl,
    categories: categories.optional(),
    timeoutMs: timeoutMs.optional(),
  }),
  /**
   * any Stremio stream addon. Its URL often carries private configuration, so the URL
   * itself is the secret (manifest URL or base URL); the config holds no URL.
   */
  "stremio-addon": z.object({ timeoutMs: timeoutMs.optional() }),
  /** the playing addon's own debrid account library (TorBox / Real-Debrid); no settings */
  "debrid-library": z.object({ timeoutMs: timeoutMs.optional() }),
  /** our own database of hashes learned from earlier searches and plays (built in) */
  learned: z.object({}),
  /**
   * Nyaa (anime torrents) RSS search. url: the site or a mirror (default NYAA_DEFAULT_URL);
   * categories: Nyaa category ids such as "1_2" (anime, English-translated), "1_0" (all
   * anime); filter: 0 none, 1 no remakes, 2 trusted uploaders only.
   */
  nyaa: z.object({
    url: httpUrl.optional(),
    categories: z
      .array(z.string().regex(/^\d_\d$/, "a Nyaa category such as 1_2"))
      .min(1)
      .max(5)
      .optional(),
    filter: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
    timeoutMs: timeoutMs.optional(),
  }),
  /** SeaDex best-release lists by AniList id (url default SEADEX_DEFAULT_URL) */
  seadex: z.object({ url: httpUrl.optional(), timeoutMs: timeoutMs.optional() }),
} satisfies Record<SourceKind, z.ZodType>;

export const NYAA_DEFAULT_URL = "https://nyaa.si";
/** "1_2": Anime - English-translated */
export const NYAA_DEFAULT_CATEGORIES: readonly string[] = ["1_2"];
/** releases.moe, the former host, redirects here */
export const SEADEX_DEFAULT_URL = "https://seadex.moe";

export type SourceConfigOf<K extends SourceKind> = z.infer<(typeof SOURCE_CONFIG_SCHEMAS)[K]>;
export type SourceConfig = SourceConfigOf<SourceKind>;

export interface SourceKindInfo {
  label: string;
  /** whether the encrypted secret is unused, optional or required */
  secret: "none" | "optional" | "required";
  /** form label for the secret field, e.g. "API key" or "Addon URL" */
  secretLabel: string;
  /** false: built in, cannot be created / edited through the API */
  creatable: boolean;
}

export const SOURCE_KIND_INFO: Record<SourceKind, SourceKindInfo> = {
  prowlarr: { label: "Prowlarr", secret: "required", secretLabel: "API key", creatable: true },
  torznab: { label: "Torznab", secret: "optional", secretLabel: "API key", creatable: true },
  "stremio-addon": {
    label: "Stremio addon",
    secret: "required",
    secretLabel: "Addon URL (manifest or base)",
    creatable: true,
  },
  "debrid-library": {
    label: "Debrid library",
    secret: "none",
    secretLabel: "",
    creatable: true,
  },
  learned: { label: "Learned hashes", secret: "none", secretLabel: "", creatable: false },
  nyaa: { label: "Nyaa (anime)", secret: "none", secretLabel: "", creatable: true },
  seadex: {
    label: "SeaDex (best anime releases)",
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
  /** uuid for stored sources; "env:prowlarr" / "builtin:learned" for implicit ones */
  id: string;
  kind: SourceKind;
  name: string;
  enabled: boolean;
  position: number;
  config: Record<string, unknown>;
  /** recognition hint for the secret (last 4 chars; host for URL secrets); never the secret */
  keyHint: string | null;
  hasSecret: boolean;
  /** "db": editable; "env": Prowlarr from Worker secrets; "builtin": always on */
  origin: "db" | "env" | "builtin";
  readOnly: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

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

/** ids of the implicit sources */
export const ENV_PROWLARR_SOURCE_ID = "env:prowlarr";
export const LEARNED_SOURCE_ID = "builtin:learned";
