/**
 * Dialog layout rules that only show up visually: a scrolling or gutter-reserving dialog root
 * leaves empty strips at its sides and keeps the footer band off its edges. Long dialogs scroll a
 * DialogBody instead (components/dialog-body.tsx).
 */
import { describe, expect, it } from "vite-plus/test";
import styles from "./styles.css?raw";

const sources = import.meta.glob<string>(["./components/**/*.tsx", "!./components/ui/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

const CONTENT_SLOTS = ["dialog-content", "alert-dialog-content", "sheet-content"];

/** Innermost `selector { declarations }` rules of a stylesheet, comments removed. */
function cssRules(css: string): { selector: string; body: string }[] {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: (m[1] ?? "").trim(),
    body: m[2] ?? "",
  }));
}

describe("styles.css", () => {
  const rules = cssRules(styles);

  it("is read as text (tests blank CSS unless it is imported ?raw)", () => {
    expect(rules.length).toBeGreaterThan(10);
  });

  it("never gives a dialog, alert dialog or sheet content root a scrollbar gutter", () => {
    const offending = rules.filter(
      (r) =>
        /scrollbar-gutter/.test(r.body) &&
        CONTENT_SLOTS.some((slot) => r.selector.includes(`[data-slot="${slot}"]`)),
    );
    expect(offending.map((r) => r.selector)).toEqual([]);
  });

  it("reserves the dialog body's gutter inside its right padding", () => {
    const body = rules.find((r) => r.selector === '[data-slot="dialog-body"]');
    expect(body?.body).toMatch(/scrollbar-gutter:\s*stable;/);
    expect(body?.body).toMatch(/scrollbar-width:\s*thin;/);
    expect(body?.body).toMatch(/padding-right:[^;]*1rem - var\(--thin-scrollbar-width/);
  });
});

describe("dialog components", () => {
  const files = Object.entries(sources);

  it("finds the dialogs", () => {
    expect(files.filter(([, src]) => src.includes("<DialogContent")).length).toBeGreaterThan(5);
  });

  it("never makes a content root a scroll container", () => {
    const offending: string[] = [];
    for (const [path, src] of files) {
      for (const m of src.matchAll(/<(?:AlertDialogContent|DialogContent|SheetContent)\b[^>]*>/g)) {
        if (/overflow-|max-h-/.test(m[0])) offending.push(`${path}: ${m[0]}`);
      }
    }
    expect(offending).toEqual([]);
  });

  it("gives every height-capped dialog a scrolling body", () => {
    const missing = files
      .filter(([, src]) => src.includes("SCROLLING_DIALOG_CONTENT,"))
      .filter(([, src]) => !src.includes("<DialogBody"))
      .map(([path]) => path);
    expect(missing).toEqual([]);
  });
});
