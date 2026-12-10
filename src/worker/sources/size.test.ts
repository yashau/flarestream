import { describe, expect, it } from "vite-plus/test";
import { readDisplaySize, sizeFields } from "./size.ts";

describe("readDisplaySize", () => {
  it("reads binary units with their rounding margin", () => {
    expect(readDisplaySize("700", "MiB")).toEqual({ bytes: 700 * 1024 ** 2, tolerance: 524_288 });
    expect(readDisplaySize("1.4", "GiB")).toEqual({
      bytes: Math.round(1.4 * 1024 ** 3),
      tolerance: Math.ceil(0.05 * 1024 ** 3),
    });
  });

  it("lets a decimal unit mean either 10^n or 2^n bytes", () => {
    const s = readDisplaySize("1,4", "GB");
    expect(s?.bytes).toBe(1_400_000_000);
    // 1.4 GiB written as "1.4 GB", and anything that rounds to 1.4 either way
    for (const truth of [1.4 * 1024 ** 3, 1.449 * 1024 ** 3, 1.351e9]) {
      expect(Math.abs(truth - (s?.bytes ?? 0))).toBeLessThanOrEqual(s?.tolerance ?? 0);
    }
    expect(Math.abs(1.6e9 - (s?.bytes ?? 0))).toBeGreaterThan(s?.tolerance ?? 0);
  });

  it("is exact for bytes and rejects junk", () => {
    expect(readDisplaySize("3", "Bytes")).toEqual({ bytes: 3, tolerance: 0 });
    expect(readDisplaySize("", "GB")).toBeNull();
    expect(readDisplaySize("1.4", "parsecs")).toBeNull();
    expect(readDisplaySize("0", "GB")).toBeNull();
  });

  it("only rounded sizes carry a tolerance", () => {
    expect(sizeFields({ bytes: 5, tolerance: 0 })).toEqual({ sizeBytes: 5 });
    expect(sizeFields({ bytes: 5, tolerance: 2 })).toEqual({ sizeBytes: 5, sizeTolerance: 2 });
    expect(sizeFields(null)).toEqual({ sizeBytes: null });
  });
});
