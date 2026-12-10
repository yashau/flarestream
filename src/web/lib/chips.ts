/** Parsing for chip inputs (keywords, language codes, patterns, groups). Pure. */
import { patternProblem } from "@shared/regex-rules.ts";

export interface ChipRules {
  /** Normalise a single token (e.g. lowercase); return null to reject it. */
  normalize: (token: string) => string | null;
  /** One value per line: commas and semicolons belong to the value (regular expressions). */
  lines?: boolean;
  /** Why a rejected token was rejected (shown next to it); absent = one generic hint. */
  explain?: (token: string) => string | null;
}

export interface ChipAddResult {
  values: string[];
  /** Tokens that failed `normalize` (shown to the user). */
  rejected: string[];
}

/** Characters that end a chip as it is typed. */
export function chipSeparators(rules: Pick<ChipRules, "lines">): RegExp {
  return rules.lines ? /\n/ : /[,;\n]/;
}

/**
 * Split raw input on commas, semicolons and newlines (newlines only with `lines`); spaces inside
 * a token are kept.
 */
export function splitChips(raw: string, lines = false): string[] {
  return raw
    .split(lines ? /\n+/ : /[,;\n]+/)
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
  for (const token of splitChips(raw, rules.lines)) {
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

/** Release-name patterns: one per line, kept as typed, rejected with the reason when unsafe. */
export const regexRules: ChipRules = {
  normalize: (token) => (patternProblem(token) === null ? token : null),
  lines: true,
  explain: patternProblem,
};

/** Release-group names: no brackets or leading dash (people paste "-GROUP" or "[Group]"). */
export const groupRules: ChipRules = {
  normalize: (token) => {
    const name = token
      .trim()
      .replace(/^[[(【]\s*(.*?)\s*[\])】]$/, "$1")
      .replace(/^-+/, "")
      .trim();
    return name.length > 0 && name.length <= 64 ? name : null;
  },
};

/** ISO 639-1: exactly two letters, stored lowercase. */
export const languageRules: ChipRules = {
  normalize: (token) => {
    const code = token.toLowerCase();
    return /^[a-z]{2}$/.test(code) ? code : null;
  },
};
