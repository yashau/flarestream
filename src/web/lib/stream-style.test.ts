import { describe, expect, it } from "vite-plus/test";
import { PRESET_TEMPLATES } from "@shared/stream-format.ts";
import { nextFormat } from "./stream-style.ts";

describe("nextFormat", () => {
  it("starts Custom from the style that was shown", () => {
    expect(nextFormat(undefined, "custom")).toEqual({
      style: "custom",
      ...PRESET_TEMPLATES.default,
    });
    expect(nextFormat({ style: "tv" }, "custom")).toEqual({
      style: "custom",
      ...PRESET_TEMPLATES.tv,
    });
  });

  it("keeps the person's templates when switching away and back", () => {
    const mine = { style: "custom" as const, name: "{tag}", description: "{file}" };
    const away = nextFormat(mine, "compact");
    expect(away).toEqual({ ...mine, style: "compact" });
    expect(nextFormat(away, "custom")).toEqual(mine);
  });
});
