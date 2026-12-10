import { SOURCE_CONFIG_SCHEMAS, type Source } from "@shared/sources.ts";
import { z } from "zod";
import { describe, expect, it } from "vite-plus/test";
import {
  configFromForm,
  configToForm,
  describeConfig,
  emptySourceForm,
  sourceSummary,
  sourceFormErrors,
  sourceFormFromSource,
  toSourceInput,
  toSourcePatch,
} from "./source-form.ts";

const source = (over: Partial<Source> = {}): Source => ({
  id: "s1",
  kind: "torznab",
  name: "Jackett",
  enabled: true,
  position: 0,
  config: { url: "http://jackett:9117/api", categories: [2000, 5000], timeoutMs: 5000 },
  keyHint: "ab12",
  hasSecret: true,
  origin: "db",
  readOnly: false,
  createdAt: null,
  updatedAt: null,
  lastTest: null,
  ...over,
});

describe("describeConfig", () => {
  it("turns a kind's schema into form fields, with its descriptions as help", () => {
    const fields = describeConfig(SOURCE_CONFIG_SCHEMAS.torznab);
    expect(fields.map((f) => [f.key, f.kind, f.optional])).toEqual([
      ["url", "url", false],
      ["categories", "number-list", true],
      ["timeoutMs", "number", true],
    ]);
    expect(fields[0]).toMatchObject({
      label: "URL",
      help: SOURCE_CONFIG_SCHEMAS.torznab.shape.url.description,
    });
    expect(fields[2]).toMatchObject({
      label: "Timeout",
      unit: "ms",
      min: 1000,
      max: 15000,
      help: SOURCE_CONFIG_SCHEMAS.torznab.shape.timeoutMs.description,
    });
  });

  it("handles kinds it has never seen: text, numbers, switches, choices, lists", () => {
    const schema = z.object({
      apiBase: z.string().describe("API base path"),
      pageSize: z.number().int().min(1).max(100).optional(),
      onlyFreeleech: z.boolean().optional(),
      mode: z.enum(["fast", "full"]).default("fast"),
      tags: z.array(z.string()).optional(),
    });
    expect(describeConfig(schema)).toMatchObject([
      { key: "apiBase", kind: "text", label: "API base", help: "API base path", optional: false },
      { key: "pageSize", kind: "number", label: "Page size", min: 1, max: 100 },
      { key: "onlyFreeleech", kind: "boolean", label: "Only freeleech" },
      { key: "mode", kind: "enum", options: ["fast", "full"], optional: true },
      { key: "tags", kind: "text-list" },
    ]);
  });

  it("has no fields for kinds without settings", () => {
    expect(describeConfig(SOURCE_CONFIG_SCHEMAS.learned)).toEqual([]);
  });
});

describe("config <-> form values", () => {
  const fields = describeConfig(SOURCE_CONFIG_SCHEMAS.torznab);

  it("round-trips, editing categories as chips", () => {
    const form = configToForm(fields, source().config);
    expect(form).toEqual({
      url: "http://jackett:9117/api",
      categories: ["2000", "5000"],
      timeoutMs: 5000,
    });
    expect(configFromForm(fields, form)).toEqual(source().config);
  });

  it("leaves out empty optional values so the server default applies", () => {
    const form = configToForm(fields, {});
    expect(form).toEqual({ url: "", categories: [], timeoutMs: null });
    expect(configFromForm(fields, { ...form, url: " http://x " })).toEqual({ url: "http://x" });
  });
});

describe("sourceSummary", () => {
  it("lists the host and set options, never the secret", () => {
    expect(sourceSummary(source())).toEqual([
      "jackett:9117",
      "Categories 2000, 5000",
      "Timeout 5000 ms",
    ]);
    expect(sourceSummary(source({ kind: "stremio-addon", config: {} }))).toEqual([]);
  });
});

describe("source form", () => {
  it("validates name, config and a required secret on create", () => {
    const values = { ...emptySourceForm("zilean"), name: " " };
    expect(sourceFormErrors(values, null)).toEqual({
      name: "Give it a name",
      "config.url": expect.any(String),
    });
    const ok = { ...values, name: "Zilean", config: { url: "http://z:8181" }, secret: "k" };
    expect(sourceFormErrors(ok, null)).toEqual({});
    expect(toSourceInput(ok)).toEqual({
      kind: "zilean",
      name: "Zilean",
      enabled: true,
      config: { url: "http://z:8181" },
      secret: "k",
    });
    const addon = { ...emptySourceForm("stremio-addon"), name: "Addon" };
    expect(sourceFormErrors(addon, null)).toEqual({
      secret: "Addon URL (manifest or base) is required",
    });
  });

  it("keeps a saved secret when the box is left empty, and can clear an optional one", () => {
    const existing = source();
    const values = sourceFormFromSource(existing);
    expect(values.secret).toBe("");
    expect(sourceFormErrors(values, existing)).toEqual({});
    expect(toSourcePatch(values, existing)).toEqual({});
    expect(toSourcePatch({ ...values, clearSecret: true }, existing)).toEqual({ secret: null });
    expect(toSourcePatch({ ...values, name: "J2", secret: "new" }, existing)).toEqual({
      name: "J2",
      secret: "new",
    });
    expect(
      toSourcePatch({ ...values, config: { ...values.config, timeoutMs: 9000 } }, existing),
    ).toEqual({
      config: { url: "http://jackett:9117/api", categories: [2000, 5000], timeoutMs: 9000 },
    });
  });

  it("a stremio addon's secret is its URL and is required on create only", () => {
    const values = { ...emptySourceForm("stremio-addon"), name: "Addon" };
    expect(sourceFormErrors(values, null)).toEqual({
      secret: "Addon URL (manifest or base) is required",
    });
    const existing = source({ kind: "stremio-addon", config: {}, keyHint: "addon.example" });
    expect(sourceFormErrors(sourceFormFromSource(existing), existing)).toEqual({});
  });
});
