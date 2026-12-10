/**
 * Language detection from the tag region of a release name.
 * Returns ISO 639-1 codes, plus "multi" for multi-language / dual-audio releases.
 * Only the tag region is scanned so titles like "The French Connection" stay clean.
 */
import { bounded } from "./text.ts";

/** Whole words / scene tags, case-insensitive. Order defines output order. */
const WORDS: [string, string][] = [
  ["en", "english|eng"],
  ["fr", "french|fran[cç]ais|truefrench|vff|vfq|vfi|vf2|vf|vostfr|subfrench|fre|fra"],
  ["es", "spanish|espa[nñ]ol|castellano|latino|spa|esp"],
  ["it", "italian|italiano|ita"],
  ["de", "german|deutsch|ger|deu"],
  ["pt", "portuguese|portugu[eê]s|brazilian|dublado|pt-?br|por"],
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

/** Two-letter flags only count when upper-case ("ITA-EN", "[FR]"), never "it"/"de" as words. */
const FLAGS = ["EN", "FR", "ES", "IT", "DE", "PT", "RU", "JP", "KR", "PL", "NL", "TR"];
const FLAG_TO_ISO: Record<string, string> = { JP: "ja", KR: "ko" };

const MULTI = bounded("multi(?:-? ?(?:audio|lang(?:uages?)?|\\d+))?|dual-? ?audio|dual");

const WORD_RULES = WORDS.map(([code, src]) => [code, bounded(src)] as const);
const FLAG_RULES = FLAGS.map(
  (flag) => [FLAG_TO_ISO[flag] ?? flag.toLowerCase(), bounded(flag, "")] as const,
);

export function detectLanguages(region: string): string[] {
  const found = new Set<string>();
  for (const [code, re] of WORD_RULES) if (re.test(region)) found.add(code);
  for (const [code, re] of FLAG_RULES) if (re.test(region)) found.add(code);
  const out = WORDS.map(([code]) => code).filter((c) => found.has(c));
  if (MULTI.test(region)) out.push("multi");
  return out;
}
