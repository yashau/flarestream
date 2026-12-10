import { describe, expect, it } from "vite-plus/test";
import { ADDON_LABELS, addonColumns } from "./addon-labels.ts";

// every component and page, the shadcn registry excepted
const sources = import.meta.glob<string>(
  ["../components/**/*.tsx", "!../components/ui/**", "../routes/**/*.tsx"],
  { query: "?raw", import: "default", eager: true },
);

describe("addon labels", () => {
  it('shows the recipient field as "Name"', () => {
    expect(ADDON_LABELS.recipient).toBe("Name");
  });

  it("gives admins a Person column right after the name; users don't get one", () => {
    expect(addonColumns(true).map((c) => ADDON_LABELS[c])).toEqual([
      "Name",
      "Person",
      "Account",
      "Status",
      "Last seen",
    ]);
    expect(addonColumns(false)).not.toContain("person");
  });

  it('no longer says "Recipient" anywhere in the UI', () => {
    const files = Object.entries(sources);
    expect(files.length).toBeGreaterThan(20);
    const offending = files
      .filter(([, src]) => /["'>`]\s*Recipient\b|\bRecipient\s*["'<`]/.test(src))
      .map(([path]) => path);
    expect(offending).toEqual([]);
  });
});
