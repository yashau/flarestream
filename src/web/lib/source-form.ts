/**
 * Source add/edit form, generated from each kind's zod config schema (SOURCE_CONFIG_SCHEMAS) and
 * SOURCE_KIND_INFO, so a new source kind needs no UI code. Pure.
 */
import {
  SOURCE_CONFIG_SCHEMAS,
  SOURCE_KIND_INFO,
  SOURCE_TIMEOUT_DEFAULT_MS,
  type Source,
  type SourceInput,
  type SourceKind,
  type SourcePatch,
} from "@shared/sources.ts";
import type { z } from "zod";

export type ConfigFieldKind =
  | "url"
  | "text"
  | "number"
  /** a number of milliseconds (key ending in "Ms"), edited in seconds */
  | "seconds"
  | "boolean"
  | "enum"
  | "number-list"
  | "text-list";

export interface ConfigField {
  key: string;
  kind: ConfigFieldKind;
  label: string;
  help?: string;
  optional: boolean;
  /** in the unit the form edits (seconds for "seconds") */
  min?: number;
  max?: number;
  options?: string[];
}

export type ConfigValue = string | number | null | boolean | string[];
export type ConfigFormValues = Record<string, ConfigValue>;

/** Labels and help for keys the current kinds use; other keys get a label from their name. */
const KNOWN_KEYS: Record<string, { label: string; help?: string }> = {
  url: { label: "URL" },
  timeoutMs: {
    label: "Timeout",
    help: `Seconds to wait for this source before searching on without it. Empty: ${SOURCE_TIMEOUT_DEFAULT_MS / 1000}.`,
  },
  categories: {
    label: "Categories",
    help: "Newznab category ids, e.g. 2000 for movies and 5000 for TV. Empty: all categories.",
  },
};

/** Per-kind help for the URL field; kinds without an entry get none. */
const URL_HELP: Partial<Record<SourceKind, string>> = {
  prowlarr: "Prowlarr's base URL, e.g. http://prowlarr:9696.",
  torznab: "The Torznab endpoint, e.g. http://jackett:9117/api/v2.0/indexers/all/results/torznab.",
};

/** "onlyFreeleech" -> "Only freeleech" */
function humanize(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

interface ZodInternals {
  _zod: { def: { type: string; innerType?: ZodLike; element?: ZodLike } };
  description?: string;
  format?: string | null;
  minValue?: number | null;
  maxValue?: number | null;
  options?: readonly unknown[];
  shape?: Record<string, ZodLike>;
}
type ZodLike = ZodInternals;

function unwrap(schema: ZodLike): { inner: ZodLike; optional: boolean; description?: string } {
  let inner = schema;
  let optional = false;
  let description = schema.description;
  while (
    ["optional", "default", "nullable"].includes(inner._zod.def.type) &&
    inner._zod.def.innerType
  ) {
    optional = true;
    inner = inner._zod.def.innerType;
    description ??= inner.description;
  }
  return { inner, optional, description };
}

function fieldKind(key: string, inner: ZodLike): ConfigFieldKind {
  const type = inner._zod.def.type;
  if (type === "string") return inner.format === "url" ? "url" : "text";
  if (type === "number") return key.endsWith("Ms") ? "seconds" : "number";
  if (type === "boolean") return "boolean";
  if (type === "enum") return "enum";
  if (type === "array") {
    return inner._zod.def.element?._zod.def.type === "number" ? "number-list" : "text-list";
  }
  return "text";
}

/** Form fields for a kind's config schema, in schema order. */
export function describeConfig(schema: z.ZodType, kind?: SourceKind): ConfigField[] {
  const shape = (schema as unknown as ZodLike).shape ?? {};
  return Object.entries(shape).map(([key, fieldSchema]) => {
    const { inner, optional, description } = unwrap(fieldSchema);
    const fieldType = fieldKind(key, inner);
    const known = KNOWN_KEYS[key];
    const field: ConfigField = {
      key,
      kind: fieldType,
      label: description ?? known?.label ?? humanize(key),
      optional,
    };
    const help = key === "url" && kind ? URL_HELP[kind] : known?.help;
    if (help) field.help = help;
    if (fieldType === "number" || fieldType === "seconds") {
      const scale = fieldType === "seconds" ? 1000 : 1;
      if (typeof inner.minValue === "number" && Number.isFinite(inner.minValue)) {
        field.min = inner.minValue / scale;
      }
      if (typeof inner.maxValue === "number" && Number.isFinite(inner.maxValue)) {
        field.max = inner.maxValue / scale;
      }
    }
    if (fieldType === "enum") field.options = (inner.options ?? []).map(String);
    return field;
  });
}

export function configFields(kind: SourceKind): ConfigField[] {
  return describeConfig(SOURCE_CONFIG_SCHEMAS[kind], kind);
}

export function configToForm(
  fields: readonly ConfigField[],
  config: Record<string, unknown>,
): ConfigFormValues {
  const out: ConfigFormValues = {};
  for (const f of fields) {
    const v = config[f.key];
    switch (f.kind) {
      case "number":
        out[f.key] = typeof v === "number" ? v : null;
        break;
      case "seconds":
        out[f.key] = typeof v === "number" ? v / 1000 : null;
        break;
      case "boolean":
        out[f.key] = v === true;
        break;
      case "number-list":
      case "text-list":
        out[f.key] = Array.isArray(v) ? v.map(String) : [];
        break;
      default:
        out[f.key] = typeof v === "string" ? v : "";
    }
  }
  return out;
}

/** Back to a config object; empty optional values are left out so server defaults apply. */
export function configFromForm(
  fields: readonly ConfigField[],
  values: ConfigFormValues,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = values[f.key];
    switch (f.kind) {
      case "number":
      case "seconds": {
        if (typeof v !== "number") break;
        out[f.key] = f.kind === "seconds" ? Math.round(v * 1000) : v;
        break;
      }
      case "boolean":
        if (v === true || !f.optional) out[f.key] = v === true;
        break;
      case "number-list":
      case "text-list": {
        const list = Array.isArray(v) ? v : [];
        if (list.length === 0 && f.optional) break;
        out[f.key] = f.kind === "number-list" ? list.map(Number) : list;
        break;
      }
      default: {
        const text = typeof v === "string" ? v.trim() : "";
        if (text !== "" || !f.optional) out[f.key] = text;
      }
    }
  }
  return out;
}

export interface SourceFormValues {
  kind: SourceKind;
  name: string;
  enabled: boolean;
  config: ConfigFormValues;
  /** empty = keep the saved one (edit) */
  secret: string;
  /** edit, optional secret: remove the saved one */
  clearSecret: boolean;
}

export function emptySourceForm(kind: SourceKind): SourceFormValues {
  return {
    kind,
    name: "",
    enabled: true,
    config: configToForm(configFields(kind), {}),
    secret: "",
    clearSecret: false,
  };
}

export function sourceFormFromSource(source: Source): SourceFormValues {
  return {
    kind: source.kind,
    name: source.name,
    enabled: source.enabled,
    config: configToForm(configFields(source.kind), source.config),
    secret: "",
    clearSecret: false,
  };
}

function rangeMessage(f: ConfigField): string {
  const unit = f.kind === "seconds" ? " seconds" : "";
  if (f.min !== undefined && f.max !== undefined) return `Between ${f.min} and ${f.max}${unit}`;
  if (f.min !== undefined) return `At least ${f.min}${unit}`;
  return `At most ${f.max}${unit}`;
}

/**
 * Errors keyed "name", "secret" or "config.<key>"; empty when the form can be saved.
 * `existing` is the source being edited (null when adding).
 */
export function sourceFormErrors(
  values: SourceFormValues,
  existing: Source | null,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = values.name.trim();
  if (name === "") errors.name = "Give it a name";
  else if (name.length > 60) errors.name = "At most 60 characters";

  const fields = configFields(values.kind);
  const parsed = SOURCE_CONFIG_SCHEMAS[values.kind].safeParse(
    configFromForm(fields, values.config),
  );
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "");
      const path = `config.${key}`;
      if (errors[path]) continue;
      const field = fields.find((f) => f.key === key);
      if (field && (field.kind === "number" || field.kind === "seconds")) {
        errors[path] =
          issue.code === "too_big" || issue.code === "too_small"
            ? rangeMessage(field)
            : "Enter a whole number";
      } else if (field?.kind === "url") {
        errors[path] = "Enter a full URL starting with http:// or https://";
      } else {
        errors[path] = issue.message.charAt(0).toUpperCase() + issue.message.slice(1);
      }
    }
  }

  const info = SOURCE_KIND_INFO[values.kind];
  const hasSaved = existing?.hasSecret === true && !values.clearSecret;
  if (info.secret === "required" && values.secret.trim() === "" && !hasSaved) {
    errors.secret = `${info.secretLabel} is required`;
  }
  return errors;
}

export function toSourceInput(values: SourceFormValues): SourceInput {
  const input: SourceInput = {
    kind: values.kind,
    name: values.name.trim(),
    enabled: values.enabled,
    config: configFromForm(configFields(values.kind), values.config),
  };
  const secret = values.secret.trim();
  if (secret !== "") input.secret = secret;
  return input;
}

/** Only what changed; an empty secret box keeps the saved secret. */
export function toSourcePatch(values: SourceFormValues, existing: Source): SourcePatch {
  const patch: SourcePatch = {};
  const name = values.name.trim();
  if (name !== existing.name) patch.name = name;
  if (values.enabled !== existing.enabled) patch.enabled = values.enabled;
  const fields = configFields(existing.kind);
  const next = configFromForm(fields, values.config);
  const before = configFromForm(fields, configToForm(fields, existing.config));
  if (JSON.stringify(next) !== JSON.stringify(before)) patch.config = next;
  const secret = values.secret.trim();
  if (secret !== "") patch.secret = secret;
  else if (values.clearSecret) patch.secret = null;
  return patch;
}

/** Short facts for a list row, e.g. ["jackett:9117", "Categories 2000, 5000", "Timeout 5 s"]. */
export function sourceSummary(source: Source): string[] {
  const out: string[] = [];
  for (const f of configFields(source.kind)) {
    const v = source.config[f.key];
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) continue;
    if (f.kind === "url" && typeof v === "string") {
      try {
        out.push(new URL(v).host);
      } catch {
        out.push(v);
      }
    } else if (f.kind === "seconds" && typeof v === "number") out.push(`${f.label} ${v / 1000} s`);
    else if (Array.isArray(v)) out.push(`${f.label} ${v.join(", ")}`);
    else if (typeof v === "boolean") out.push(v ? f.label : `No ${f.label.toLowerCase()}`);
    else if (typeof v === "string" || typeof v === "number") out.push(`${f.label} ${v}`);
  }
  return out;
}
