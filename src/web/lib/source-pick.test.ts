import type { Source } from "@shared/sources.ts";
import { describe, expect, it } from "vite-plus/test";
import { pickRows, startPicking, togglePicked } from "./source-pick.ts";

const src = (id: string, position: number, over: Partial<Source> = {}): Source => ({
  id,
  kind: "torznab",
  name: id.toUpperCase(),
  enabled: true,
  position,
  config: {},
  keyHint: null,
  hasSecret: false,
  origin: "db",
  readOnly: false,
  createdAt: null,
  updatedAt: null,
  lastTest: null,
  ...over,
});

const sources = [src("b", 2), src("a", 1), src("off", 3, { enabled: false })];

describe("source picking", () => {
  it("starts from every enabled source, in list order, so nothing changes yet", () => {
    expect(startPicking(sources)).toEqual(["a", "b"]);
  });

  it("lists sources in order, flags disabled ones and keeps ids of deleted sources visible", () => {
    expect(pickRows(sources, ["b", "gone"])).toEqual([
      { id: "a", name: "A", detail: "Torznab", checked: false, missing: false, locked: false },
      { id: "b", name: "B", detail: "Torznab", checked: true, missing: false, locked: false },
      {
        id: "off",
        name: "OFF",
        detail: "Torznab · off on the Sources page",
        checked: false,
        missing: false,
        locked: false,
      },
      {
        id: "gone",
        name: "Deleted source",
        detail: "No longer on the Sources page; untick to drop it",
        checked: true,
        missing: true,
        locked: false,
      },
    ]);
  });

  it("shows built-in sources ticked and locked, picked or not (they always run)", () => {
    const builtin = (id: string, position: number) =>
      src(id, position, { kind: "debrid-library", origin: "builtin", readOnly: true });
    const rows = pickRows([builtin("builtin:debrid-library", -1), src("a", 1)], ["a"]);
    expect(rows[0]).toEqual({
      id: "builtin:debrid-library",
      name: "BUILTIN:DEBRID-LIBRARY",
      detail: "Built in · always searched",
      checked: true,
      missing: false,
      locked: true,
    });
    expect(rows[1]?.locked).toBe(false);
  });

  it("toggles while keeping list order", () => {
    const order = ["a", "b", "off"];
    expect(togglePicked(["b"], "a", true, order)).toEqual(["a", "b"]);
    expect(togglePicked(["a", "b"], "a", false, order)).toEqual(["b"]);
    expect(togglePicked(["gone", "b"], "gone", false, order)).toEqual(["b"]);
  });
});
