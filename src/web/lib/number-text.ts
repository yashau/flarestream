/**
 * Parse a number input's text. `null` = empty, `undefined` = not a number (yet), e.g. "-" or "1e".
 * Accepts a comma as decimal separator ("2,5"), since phones in many locales type one.
 */
export function parseNumberText(raw: string): number | null | undefined {
  const text = raw.trim().replace(",", ".");
  if (text === "") return null;
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(text)) return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

export function formatNumberText(value: number | null): string {
  return value === null || Number.isNaN(value) ? "" : String(value);
}
