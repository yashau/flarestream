import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_FILTERS, filterProfileSchema } from "./filters.ts";

describe("filterProfileSchema", () => {
  it("accepts the default profile", () => {
    expect(filterProfileSchema.parse(DEFAULT_FILTERS)).toEqual(DEFAULT_FILTERS);
  });

  it("rejects a profile with no allowed resolutions", () => {
    expect(filterProfileSchema.safeParse({ ...DEFAULT_FILTERS, resolutions: [] }).success).toBe(
      false,
    );
  });
});
