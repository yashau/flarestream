/**
 * Language detection from a release name: which audio languages it carries and which subtitle
 * languages it mentions. Codes are ISO 639-1; "multi" marks multi-language / dual-audio audio
 * (in `audio`) or multi-language subtitles (in `subtitles`).
 *
 * Only the tag region is scanned for words, so titles like "The French Connection" stay clean.
 * Subtitle phrases ("Eng Subs", "Sub (Rus, Eng)", "ESub", "VOSTFR", "Multi-Subs", "Legendado")
 * are read first and cut out, so the languages they name never count as audio.
 */
import { bounded } from "./text.ts";

/** Whole words / scene tags, case-insensitive. Order defines output order. */
const WORDS: [string, string][] = [
  ["en", "english|eng"],
  ["fr", "french|fran[cç]ais|truefrench|vff|vfq|vfi|vf2|vf|fre|fra"],
  ["es", "spanish|espa[nñ]ol|castellano|latino|spa|esp|lat"],
  ["it", "italian|italiano|ita"],
  ["de", "german|deutsch|ger|deu"],
  ["pt", "portuguese|portugu[eê]s|brazilian|dublado|dublagem|pt-?br|por"],
  ["ru", "russian|rus"],
  ["ja", "japanese|jap|jpn"],
  ["ko", "korean|kor"],
  ["zh", "chinese|mandarin|cantonese|chi|chs|cht|zho"],
  ["hi", "hindi|hin"],
  ["ta", "tamil|tam"],
  ["te", "telugu|tel"],
  ["ml", "malayalam|mal"],
  ["kn", "kannada|kan"],
  ["bn", "bengali|bangla"],
  ["mr", "marathi"],
  ["pa", "punjabi"],
  ["ar", "arabic|ara"],
  ["tr", "turkish|tur"],
  ["pl", "polish|pol|pldub|lektor"],
  ["nl", "dutch|flemish|nld|dut"],
  ["sv", "swedish|swe"],
  ["no", "norwegian|nor"],
  ["da", "danish|dan"],
  ["fi", "finnish|fin"],
  ["el", "greek|gre"],
  ["he", "hebrew|heb"],
  ["hu", "hungarian|hun"],
  ["cs", "czech|cze|ces"],
  ["ro", "romanian|rum|ron"],
  ["uk", "ukrainian|ukr"],
  ["th", "thai|tha"],
  ["vi", "vietnamese|vie"],
  ["id", "indonesian"],
  ["fa", "persian|farsi"],
];
const ORDER = WORDS.map(([code]) => code);

/** Two-letter flags only count when upper-case ("ITA-EN", "[FR]"), never "it"/"de" as words. */
const FLAGS = ["EN", "FR", "ES", "IT", "DE", "PT", "RU", "JP", "KR", "PL", "NL", "TR"];
const FLAG_TO_ISO: Record<string, string> = { JP: "ja", KR: "ko" };

/** Flag emoji (regional-indicator pairs) by country → the language they stand for. */
const EMOJI_COUNTRY: Record<string, string> = {
  GB: "en",
  US: "en",
  AU: "en",
  FR: "fr",
  ES: "es",
  MX: "es",
  IT: "it",
  DE: "de",
  PT: "pt",
  BR: "pt",
  RU: "ru",
  JP: "ja",
  KR: "ko",
  CN: "zh",
  TW: "zh",
  HK: "zh",
  IN: "hi",
  SA: "ar",
  TR: "tr",
  PL: "pl",
  NL: "nl",
  SE: "sv",
  NO: "no",
  DK: "da",
  FI: "fi",
  GR: "el",
  IL: "he",
  HU: "hu",
  CZ: "cs",
  RO: "ro",
  UA: "uk",
  TH: "th",
  VN: "vi",
  ID: "id",
  IR: "fa",
};
const EMOJI_FLAG_RE = /([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu;
/** Cyrillic script anywhere in the name: a Russian tracker's release (Russian audio). */
const CYRILLIC_RE = /\p{Script=Cyrillic}/u;
/** Cyrillic-script languages other than Russian; naming one of these blocks the Cyrillic rule */
const OTHER_CYRILLIC = new Set(["uk"]);

/** "German DL" is the German scene's dual-language tag (German + original). */
const MULTI = bounded(
  "multi(?:-? ?(?:audio|lang(?:uages?)?|\\d+))?|dual-? ?audio|dual|(?:german|ger) dl",
);
/** "Dubbed" with no language named: the audio is a dub, its language unknown. */
const DUBBED = bounded("dub(?:bed|s)?|doblado|doblaje|dubbing|дубляж");

const LANG_WORD = WORDS.map(([, src]) => src).join("|");
const LANG_FLAG = FLAGS.join("|");
/** a language inside a subtitle phrase: any word, or a two-letter code in any case */
const SUB_LANG = `(?:${LANG_WORD}|${LANG_FLAG}|nl|sv|da|fi|no|he|ar)`;
const SUB_WORD = "(?:sub(?:s|bed|titles?|titulado|tit(?:le)?s?)?|legendas?)";
const LIST_SEP = "\\s*[,+&/]\\s*";

/** Subtitle phrases, read in this order; each one found is blanked out before the next. */
const SUB_RULES: { re: RegExp; codes: (m: RegExpMatchArray) => string[] }[] = [
  {
    // "Multi-Subs", "MultiSub", "Multiple Subtitle", "Multi Subtitles"
    re: bounded("multi(?:ple)?[ -]?sub(?:s|titles?)?"),
    codes: () => ["multi"],
  },
  {
    // "Sub (Rus, Eng)", "Subs ENG", "Sub ITA", "SubITA", "Legendas PT-BR"
    re: bounded(`${SUB_WORD}[ -]?[([]?(${SUB_LANG}(?:${LIST_SEP}${SUB_LANG})*)[)\\]]?`),
    codes: (m) => languagesIn(m[1] ?? ""),
  },
  {
    // "Eng Subs", "EngSub", "ENG-SUB", "English Subtitles", "NLSubs", "KORSUB", "Rus Sub"
    re: bounded(`(${SUB_LANG})[ -]?${SUB_WORD}`),
    codes: (m) => languagesIn(m[1] ?? ""),
  },
  { re: bounded("e-?subs?"), codes: () => ["en"] },
  // French subtitles over the original audio
  { re: bounded("vostfr|vost|stfr|subfrench"), codes: () => ["fr"] },
  // Brazilian "Legendado": original audio, Portuguese subtitles
  { re: bounded("legendado"), codes: () => ["pt"] },
  // "Subbed" in an English-language listing: English subtitles
  { re: bounded("subbed"), codes: () => ["en"] },
];

const WORD_RULES = WORDS.map(([code, src]) => [code, bounded(src)] as const);
const SUB_WORD_RULES = [
  ...WORD_RULES,
  ...[...FLAGS, "NL", "SV", "DA", "FI", "NO", "HE", "AR"].map(
    (flag) => [FLAG_TO_ISO[flag] ?? flag.toLowerCase(), bounded(flag)] as const,
  ),
];
const FLAG_RULES = FLAGS.map(
  (flag) => [FLAG_TO_ISO[flag] ?? flag.toLowerCase(), bounded(flag, "")] as const,
);

function sorted(codes: Iterable<string>): string[] {
  const set = new Set(codes);
  const out = ORDER.filter((c) => set.has(c));
  for (const c of set) if (!out.includes(c) && c !== "multi") out.push(c);
  if (set.has("multi")) out.push("multi");
  return out;
}

/** Languages named in a subtitle list ("Rus, Eng"): words or two-letter codes in any case. */
function languagesIn(list: string): string[] {
  return SUB_WORD_RULES.filter(([, re]) => re.test(list)).map(([code]) => code);
}

/** Blank out every match of `re` (positions kept), reporting each one. */
function cut(text: string, re: RegExp, onMatch: (m: RegExpMatchArray) => void): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(new RegExp(re.source, `${re.flags}g`))) {
    onMatch(m);
    out += text.slice(last, m.index) + " ".repeat(m[0].length);
    last = m.index + m[0].length;
  }
  return out + text.slice(last);
}

export interface LanguageInfo {
  /** audio languages (ISO 639-1), then "multi" for multi-language / dual audio */
  audio: string[];
  /** subtitle languages (ISO 639-1), then "multi" for multi-language subtitles */
  subtitles: string[];
  /** the name says the audio is a dub without naming its language */
  dubbed: boolean;
}

/**
 * Audio and subtitle languages from the tag region; `fullName` (the whole release name) adds
 * flag emoji and the Cyrillic-script rule, which never come from the title itself.
 */
export function detectLanguageInfo(region: string, fullName = ""): LanguageInfo {
  let rest = region;
  const subs = new Set<string>();
  for (const rule of SUB_RULES) {
    rest = cut(rest, rule.re, (m) => {
      for (const code of rule.codes(m)) subs.add(code);
    });
  }

  const audio = new Set<string>();
  for (const [code, re] of WORD_RULES) if (re.test(rest)) audio.add(code);
  for (const [code, re] of FLAG_RULES) if (re.test(rest)) audio.add(code);
  for (const m of fullName.matchAll(EMOJI_FLAG_RE)) {
    const country = [m[1], m[2]]
      .map((ch) => String.fromCharCode((ch?.codePointAt(0) ?? 0) - 0x1f1e6 + 65))
      .join("");
    const code = EMOJI_COUNTRY[country];
    if (code) audio.add(code);
  }
  if (CYRILLIC_RE.test(fullName) && ![...audio].some((c) => OTHER_CYRILLIC.has(c))) {
    audio.add("ru");
  }
  if (MULTI.test(rest)) audio.add("multi");
  const dubbed = audio.size === 0 && DUBBED.test(rest);
  return { audio: sorted(audio), subtitles: sorted(subs), dubbed };
}

/** Audio languages only (ISO 639-1 codes, plus "multi"); see detectLanguageInfo. */
export function detectLanguages(region: string, fullName = ""): string[] {
  return detectLanguageInfo(region, fullName).audio;
}

/** ISO 639-1 code for a 2- or 3-letter code or an English language name ("jpn" → "ja"). */
export function iso6391(code: string | null | undefined): string | null {
  const c = code?.trim().toLowerCase();
  if (!c) return null;
  if (/^[a-z]{2}$/.test(c)) return c;
  for (const [iso, re] of WORD_RULES) if (re.test(c) && re.exec(c)?.[0] === c) return iso;
  return null;
}
