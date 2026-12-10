import { describe, expect, it } from "vite-plus/test";
import { templateInputSchema } from "./api.ts";
import { DEFAULT_FILTERS, filterProfileSchema } from "./filters.ts";
import { BUILTIN_TEMPLATES } from "./presets.ts";

describe("BUILTIN_TEMPLATES", () => {
  it.each(BUILTIN_TEMPLATES.map((t) => [t.id, t] as const))("%s is a valid template", (_, t) => {
    expect(filterProfileSchema.parse(t.filters)).toEqual(t.filters);
    expect(templateInputSchema.safeParse(t).success).toBe(true);
    expect(t.id).toMatch(/^preset:[a-z0-9-]+$/);
    expect(t.builtin).toBe(true);
    expect(t.createdAt).toBeNull();
    expect(t.updatedAt).toBeNull();
    expect(t.description.length).toBeGreaterThan(20);
  });

  it("has unique ids and the required presets", () => {
    const ids = BUILTIN_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([
      "preset:balanced",
      "preset:home-theater-4k",
      "preset:4k-hdr10-no-dv",
      "preset:1080p-sdr",
      "preset:mobile",
      "preset:torbox-downloads",
    ]);
  });

  it("keeps cached-only as the default, with one preset that allows uncached downloads", () => {
    const uncached = BUILTIN_TEMPLATES.filter((t) => !t.filters.cachedOnly).map((t) => t.id);
    expect(uncached).toEqual(["preset:torbox-downloads"]);
    expect(DEFAULT_FILTERS.cachedOnly).toBe(true);
  });

  it("Balanced equals DEFAULT_FILTERS but does not share its arrays", () => {
    const balanced = BUILTIN_TEMPLATES[0]?.filters;
    expect(balanced).toEqual(DEFAULT_FILTERS);
    expect(balanced?.resolutions).not.toBe(DEFAULT_FILTERS.resolutions);
  });

  it("encodes each preset's intent", () => {
    const byId = Object.fromEntries(BUILTIN_TEMPLATES.map((t) => [t.id, t.filters]));
    expect(byId["preset:4k-hdr10-no-dv"]?.hdrMode).toBe("no-dv-only");
    expect(byId["preset:1080p-sdr"]?.hdrMode).toBe("sdr-only");
    expect(byId["preset:1080p-sdr"]?.resolutions).not.toContain("2160p");
    expect(byId["preset:home-theater-4k"]?.resolutions).toEqual(["2160p", "1080p"]);
    expect(byId["preset:mobile"]?.movieSizeGb.max).not.toBeNull();
    expect(byId["preset:mobile"]?.excludeCodecs).toContain("av1");
  });

  it("drops cam, telesync/TC, screener/R5 and 3D by default and in every preset", () => {
    for (const filters of [DEFAULT_FILTERS, ...BUILTIN_TEMPLATES.map((t) => t.filters)]) {
      expect(filters.excludeSources).toEqual(
        expect.arrayContaining(["cam", "telesync", "screener"]),
      );
      expect(filters.excludeVisual).toContain("3d");
    }
  });
});
