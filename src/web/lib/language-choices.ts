/**
 * Language names and parsing for the filter editor's language fields: the required / excluded
 * lists (ISO 639-1 codes plus the special values) and the original-language rules. Pure.
 */
import type { OriginalLanguageRule, SpecialLanguage } from "@shared/filters.ts";
import type { ChipRules } from "./chips.ts";

/** Languages offered in the rule pickers, most common in release names first. */
export const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  ja: "Japanese",
  ko: "Korean",
  zh: "Chinese",
  fr: "French",
  de: "German",
  es: "Spanish",
  it: "Italian",
  pt: "Portuguese",
  ru: "Russian",
  hi: "Hindi",
  ta: "Tamil",
  te: "Telugu",
  ar: "Arabic",
  tr: "Turkish",
  pl: "Polish",
  nl: "Dutch",
  sv: "Swedish",
  no: "Norwegian",
  da: "Danish",
  fi: "Finnish",
  el: "Greek",
  he: "Hebrew",
  hu: "Hungarian",
  cs: "Czech",
  ro: "Romanian",
  uk: "Ukrainian",
  th: "Thai",
  vi: "Vietnamese",
  id: "Indonesian",
  fa: "Persian",
};

export const SPECIAL_LANGUAGE_LABELS: Record<SpecialLanguage, string> = {
  original: "Original",
  multi: "Multi / dual audio",
  unknown: "Unknown",
};

/** Words typed into a list that mean one of the special values. */
const SPECIAL_ALIASES: Record<string, SpecialLanguage> = {
  original: "original",
  orig: "original",
  multi: "multi",
  dual: "multi",
  "dual audio": "multi",
  "multi / dual audio": "multi",
  unknown: "unknown",
};

function languageChipRules(allowed: readonly SpecialLanguage[]): ChipRules {
  return {
    normalize: (token) => {
      const t = token.trim().toLowerCase();
      const special = SPECIAL_ALIASES[t];
      if (special) return allowed.includes(special) ? special : null;
      return /^[a-z]{2}$/.test(t) ? t : null;
    },
  };
}

/** requiredLanguages: codes, "original", "multi" ("unknown" is always kept, so not offered). */
export const requiredLanguageRules = languageChipRules(["original", "multi"]);
/** excludedLanguages: codes and every special value. */
export const excludedLanguageRules = languageChipRules(["original", "multi", "unknown"]);

/** "fr" → "fr (French)", "multi" → "Multi / dual audio". */
export function languageChipLabel(value: string): string {
  if (value in SPECIAL_LANGUAGE_LABELS) return SPECIAL_LANGUAGE_LABELS[value as SpecialLanguage];
  const name = LANGUAGE_NAMES[value];
  return name ? `${value} (${name})` : value;
}

function languageName(code: string): string {
  return LANGUAGE_NAMES[code] ?? code.toUpperCase();
}

export interface Choice {
  value: string;
  label: string;
}

/** Every known language, plus `extra` codes (values already stored) that aren't listed. */
function languageChoices(extra: readonly (string | null)[]): Choice[] {
  const codes = Object.keys(LANGUAGE_NAMES);
  for (const c of extra) if (c && /^[a-z]{2}$/.test(c) && !codes.includes(c)) codes.push(c);
  return codes.map((c) => ({ value: c, label: languageName(c) }));
}

/** Options for one rule row's three pickers. */
export function ruleChoices(rule: OriginalLanguageRule): {
  when: Choice[];
  audio: Choice[];
  subtitles: Choice[];
} {
  const notCode = rule.whenOriginal.startsWith("not:") ? rule.whenOriginal.slice(4) : null;
  const when: Choice[] = [
    { value: "any", label: "Any language" },
    { value: "not:en", label: "Not English" },
  ];
  if (notCode && notCode !== "en") {
    when.push({ value: rule.whenOriginal, label: `Not ${languageName(notCode)}` });
  }
  const langs = languageChoices([rule.whenOriginal, rule.preferAudio, rule.preferSubtitles]);
  return {
    when: [...when, ...langs],
    audio: [{ value: "original", label: "Original language" }, ...langs],
    subtitles: [{ value: "none", label: "No preference" }, ...langs],
  };
}

/** A new rule: anime (Japanese original) in Japanese with English subtitles. */
export const NEW_RULE: OriginalLanguageRule = {
  whenOriginal: "ja",
  preferAudio: "original",
  preferSubtitles: "en",
};

/** One-line explanation: "When the original language is Japanese: Original audio, English subtitles". */
export function describeRule(rule: OriginalLanguageRule): string {
  const w = rule.whenOriginal;
  const when =
    w === "any"
      ? "Any title"
      : w.startsWith("not:")
        ? `Original language not ${languageName(w.slice(4))}`
        : `Original language ${languageName(w)}`;
  const audio =
    rule.preferAudio === "original" ? "original audio" : `${languageName(rule.preferAudio)} audio`;
  const subs = rule.preferSubtitles ? `, ${languageName(rule.preferSubtitles)} subtitles` : "";
  return `${when}: prefer ${audio}${subs}`;
}

/** Move one item up (-1) or down (+1); out-of-range moves return the list unchanged. */
export function moveRule<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(index, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}
