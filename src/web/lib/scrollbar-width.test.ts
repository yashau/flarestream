import { describe, expect, it } from "vite-plus/test";
import {
  measureThinScrollbarWidth,
  syncThinScrollbarWidth,
  THIN_SCROLLBAR_WIDTH_VAR,
} from "./scrollbar-width.ts";

/** A document whose probe element reports the given box widths. */
function fakeDocument(offsetWidth: number, clientWidth: number) {
  const appended: unknown[] = [];
  const props = new Map<string, string>();
  const probe = {
    style: { cssText: "" },
    offsetWidth,
    clientWidth,
    removed: false,
    remove() {
      this.removed = true;
    },
  };
  const doc = {
    createElement: () => probe,
    body: { append: (el: unknown) => appended.push(el) },
    documentElement: { style: { setProperty: (k: string, v: string) => props.set(k, v) } },
  };
  return { doc: doc as unknown as Document, probe, appended, props };
}

describe("measureThinScrollbarWidth", () => {
  it("is the probe's width minus its client width, with a thin vertical scrollbar", () => {
    const { doc, probe, appended } = fakeDocument(100, 90);
    expect(measureThinScrollbarWidth(doc)).toBe(10);
    expect(probe.style.cssText).toContain("overflow-y:scroll");
    expect(probe.style.cssText).toContain("scrollbar-width:thin");
    expect(appended).toEqual([probe]);
    expect(probe.removed).toBe(true);
  });

  it("is 0 for overlay scrollbars", () => {
    expect(measureThinScrollbarWidth(fakeDocument(100, 100).doc)).toBe(0);
  });
});

describe("syncThinScrollbarWidth", () => {
  it("publishes the width on <html> now and again on every resize until stopped", () => {
    const fake = fakeDocument(100, 85);
    const listeners = new Map<string, () => void>();
    const win = {
      document: fake.doc,
      addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
      removeEventListener: (type: string, fn: () => void) => {
        if (listeners.get(type) === fn) listeners.delete(type);
      },
    } as unknown as Window;

    const stop = syncThinScrollbarWidth(win);
    expect(fake.props.get(THIN_SCROLLBAR_WIDTH_VAR)).toBe("15px");

    fake.probe.clientWidth = 92; // zoomed: the scrollbar now takes 8 CSS px
    listeners.get("resize")?.();
    expect(fake.props.get(THIN_SCROLLBAR_WIDTH_VAR)).toBe("8px");

    stop();
    expect(listeners.has("resize")).toBe(false);
  });
});
