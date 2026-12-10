import { describe, expect, it } from "vite-plus/test";
import type { z } from "zod";
import { filterProfileSchema, DEFAULT_FILTERS } from "./filters.ts";
import {
  SOURCE_CONFIG_SCHEMAS,
  SOURCE_KIND_INFO,
  SOURCE_KINDS,
  sourceInputSchema,
  sourcePatchSchema,
} from "./sources.ts";

const issues = (v: unknown) => {
  const r = sourceInputSchema.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("source contract", () => {
  it("has a config schema and kind info for every kind", () => {
    for (const k of SOURCE_KINDS) {
      expect(SOURCE_CONFIG_SCHEMAS[k]).toBeDefined();
      expect(SOURCE_KIND_INFO[k].label.length).toBeGreaterThan(0);
    }
  });

  it("describes every kind and every config field (the UI builds forms from these)", () => {
    for (const k of SOURCE_KINDS) {
      expect(SOURCE_KIND_INFO[k].description.length, k).toBeGreaterThan(10);
      const shape = (SOURCE_CONFIG_SCHEMAS[k] as z.ZodObject).shape;
      for (const [field, schema] of Object.entries(shape)) {
        expect((schema as z.ZodType).description, `${k}.${field}`).toBeTruthy();
      }
    }
  });

  it("accepts a torznab source with categories and a timeout", () => {
    const r = sourceInputSchema.parse({
      kind: "torznab",
      name: "Jackett",
      config: {
        url: "https://jackett.example/api/v2.0/indexers/all/results/torznab",
        categories: [2000, 5000],
        timeoutMs: 5000,
      },
      secret: "abc123",
    });
    expect(r.enabled).toBe(true);
  });

  it("validates the config of the given kind", () => {
    expect(
      issues({ kind: "torznab", name: "x", config: { url: "ftp://x" }, secret: null }),
    ).toEqual(["config.url: must be an http(s) URL"]);
    expect(
      issues({ kind: "torznab", name: "x", config: { url: "https://x", timeoutMs: 99 } }),
    ).toHaveLength(1);
  });

  it("enforces required / forbidden secrets and built-in kinds", () => {
    expect(issues({ kind: "stremio-addon", name: "A" })).toEqual([
      "secret: Addon URL (manifest or base) is required",
    ]);
    expect(issues({ kind: "stremio-addon", name: "A", secret: "https://a/manifest.json" })).toEqual(
      [],
    );
    expect(issues({ kind: "yts", name: "Y", secret: "x" })).toEqual([
      "secret: this kind takes no secret",
    ]);
    expect(issues({ kind: "debrid-library", name: "L" })).toEqual([
      "kind: Debrid library is built in",
    ]);
    expect(issues({ kind: "learned", name: "L" })).toEqual(["kind: Learned hashes is built in"]);
  });

  it("patches allow clearing the secret with null", () => {
    expect(sourcePatchSchema.parse({ secret: null })).toEqual({ secret: null });
    expect(sourcePatchSchema.safeParse({ secret: "" }).success).toBe(false);
  });

  it("FilterProfile.sources is optional, absent by default, never empty", () => {
    expect(filterProfileSchema.safeParse({ ...DEFAULT_FILTERS, sources: [] }).success).toBe(false);
    expect(DEFAULT_FILTERS.sources).toBeUndefined();
    expect(filterProfileSchema.parse({ ...DEFAULT_FILTERS, sources: ["a", "b"] }).sources).toEqual([
      "a",
      "b",
    ]);
  });
});
