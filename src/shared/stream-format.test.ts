import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_FILTERS, filterProfileSchema } from "./filters.ts";
import {
  PRESET_TEMPLATES,
  STREAM_STYLES,
  streamFormatSchema,
  templateProblem,
  templatesFor,
} from "./stream-format.ts";

describe("stream styles", () => {
  it("every ready-made style is a valid template", () => {
    for (const t of Object.values(PRESET_TEMPLATES)) {
      expect(templateProblem(t.name)).toBeNull();
      expect(templateProblem(t.description)).toBeNull();
    }
  });

  it("the TV-safe style writes no emoji of its own", () => {
    const tv = `${PRESET_TEMPLATES.tv.name}${PRESET_TEMPLATES.tv.description}`;
    expect(tv).not.toMatch(/\p{Extended_Pictographic}/u);
    // and none of the emoji-carrying fields
    expect(tv).not.toMatch(/\{(tag|cache)\}/);
  });

  it("picks the style's templates; custom uses the stored ones", () => {
    expect(templatesFor(undefined)).toBe(PRESET_TEMPLATES.default);
    expect(templatesFor({ style: "tv", name: "{addon}" })).toBe(PRESET_TEMPLATES.tv);
    expect(templatesFor({ style: "custom", name: "{addon}" })).toEqual({
      name: "{addon}",
      description: "",
    });
  });
});

describe("streamFormatSchema (validation on save)", () => {
  const ok = (v: unknown) => streamFormatSchema.safeParse(v).success;
  const issues = (v: unknown) => {
    const r = streamFormatSchema.safeParse(v);
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  };

  it("accepts every style and valid custom templates", () => {
    for (const style of STREAM_STYLES.filter((s) => s !== "custom"))
      expect(ok({ style })).toBe(true);
    expect(ok({ style: "custom", name: "{tag} {addon}", description: "{file}\n{size}" })).toBe(
      true,
    );
  });

  it("reports a broken template on its field", () => {
    expect(issues({ style: "custom", name: "{addon", description: "{nope}" })).toEqual([
      'name: Unclosed "{" at 1',
      'description: Unknown field "nope"',
    ]);
    expect(issues({ style: "custom", description: "{file}" })).toEqual([
      "name: A custom style needs a name template",
    ]);
    // a stored custom template is checked even while a ready-made style is chosen
    expect(issues({ style: "compact", name: "<i>{addon}</i>" })).toEqual([
      "name: Plain text only: < and > are not allowed",
    ]);
    expect(ok({ style: "fancy" })).toBe(false);
  });

  it("is part of the filter profile, optional", () => {
    expect(filterProfileSchema.safeParse(DEFAULT_FILTERS).success).toBe(true);
    const withFormat = { ...DEFAULT_FILTERS, format: { style: "tv" } };
    expect(filterProfileSchema.safeParse(withFormat).success).toBe(true);
    const broken = { ...DEFAULT_FILTERS, format: { style: "custom", name: "{x}" } };
    expect(filterProfileSchema.safeParse(broken).success).toBe(false);
  });
});
