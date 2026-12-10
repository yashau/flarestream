import { describe, expect, it } from "vite-plus/test";
import type { ProviderCheck, ProviderVerdict } from "@shared/diagnostics.ts";
import { verdictCounts } from "./diagnostics-api.ts";

const check = (name: string, verdict: ProviderVerdict): ProviderCheck => ({
  name,
  label: name,
  group: "metadata",
  usedFor: "",
  keyConfigured: null,
  verdict,
  httpStatus: null,
  latencyMs: 0,
  detail: "",
});

describe("verdictCounts", () => {
  it("counts each verdict in a fixed order and leaves out zeros", () => {
    const checks = [
      check("a", "skipped"),
      check("b", "ok"),
      check("c", "blocked"),
      check("d", "ok"),
    ];
    expect(verdictCounts({ checkedAt: "", subrequests: 0, checks })).toEqual([
      ["ok", 2],
      ["blocked", 1],
      ["skipped", 1],
    ]);
  });
});
