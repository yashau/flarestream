/** Parsing for chip inputs (keywords, language codes). Pure. */

export interface ChipRules {
  /** Normalise a single token (e.g. lowercase); return null to reject it. */
  normalize: (token: string) => string | null;
}

export interface ChipAddResult {
  values: string[];
  /** Tokens that failed `normalize` (shown to the user). */
  rejected: string[];
}

/** Split raw input on commas, semicolons and newlines; spaces inside a token are kept. */
export function splitChips(raw: string): string[] {
  return raw
    .split(/[,;\n]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

/** Append parsed tokens to `existing`, skipping case-insensitive duplicates. */
export function addChips(
  existing: readonly string[],
  raw: string,
  rules: ChipRules,
): ChipAddResult {
  const values = [...existing];
  const seen = new Set(existing.map((v) => v.toLowerCase()));
  const rejected: string[] = [];
  for (const token of splitChips(raw)) {
    const value = rules.normalize(token);
    if (value === null) {
      rejected.push(token);
      continue;
    }
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    values.push(value);
  }
  return { values, rejected };
}

/** Free-text keywords: trimmed, kept as typed. */
export const keywordRules: ChipRules = {
  normalize: (token) => token,
};

/** ISO 639-1: exactly two letters, stored lowercase. */
export const languageRules: ChipRules = {
  normalize: (token) => {
    const code = token.toLowerCase();
    return /^[a-z]{2}$/.test(code) ? code : null;
  },
};
