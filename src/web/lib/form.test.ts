import { describe, expect, it } from "vite-plus/test";
import { visibleErrors } from "./form.ts";

describe("visibleErrors", () => {
  it("hides errors on untouched fields", () => {
    expect(visibleErrors({ isTouched: false, errors: [{ message: "Required" }] })).toEqual([]);
  });

  it("normalises schema issues and strings, dropping anything without a message", () => {
    expect(
      visibleErrors({
        isTouched: true,
        errors: [{ message: "Too small" }, "Required", undefined, { code: "x" }, { message: 3 }],
      }),
    ).toEqual([{ message: "Too small" }, { message: "Required" }]);
  });
});
