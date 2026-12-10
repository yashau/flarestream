/**
 * Library torrent names → something the release parser reads well (pure):
 * - a bare info hash as the name: the largest video file's name instead (none: hidden);
 * - quality tokens glued to words ("2160pHD") are split;
 * - Russian "Сезон N" and Chinese "第N季" become "S0N" (the parser knows only Latin tags);
 * - a name with both a non-Latin title and its English one keeps the English one
 *   ("Властелин колец … The Lord of the Rings The Rings of Power").
 * Also unicode-aware keys for titles with no Latin letters.
 */
import type { LibraryItem } from "../sources/debrid-library.ts";

const HASH_NAME = /^\s*[0-9a-f]{40}\s*$/i;
const CN_DIGITS: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

export const isHashName = (name: string) => HASH_NAME.test(name);

/** "十二" → 12, "四" → 4, "3" → 3; null when unreadable */
export function chineseNumber(s: string): number | null {
  if (/^\d{1,2}$/.test(s)) return Number(s);
  if (!/^[一二三四五六七八九十]{1,3}$/.test(s)) return null;
  if (s === "十") return 10;
  const [a, b, c] = [s.charAt(0), s.charAt(1), s.charAt(2)];
  if (a === "十") return 10 + (CN_DIGITS[b] ?? 0);
  if (b === "十") return (CN_DIGITS[a] ?? 0) * 10 + (CN_DIGITS[c] ?? 0);
  return s.length === 1 ? (CN_DIGITS[s] ?? null) : null;
}

const pad = (n: number) => `S${String(n).padStart(2, "0")}`;

/** the name the parser should read; null = not a usable title (hide the torrent) */
export function nameForParsing(item: LibraryItem): string | null {
  let name = item.name;
  if (isHashName(name)) {
    if (!item.largestVideo) return null;
    name = item.largestVideo;
  }
  return name
    .replace(/(\d{3,4}[pi])(?=[A-Za-z])/g, "$1 ")
    .replace(/Сезон[ыа]?\s*(\d{1,2})/giu, (_m, n: string) => ` ${pad(Number(n))} `)
    .replace(/Сери[ияй]\s*\d{1,4}(?:\s*-\s*\d{1,4})?(?:\s*из\s*\d{1,4})?/giu, " ")
    .replace(/第\s*([\d一二三四五六七八九十]{1,3})\s*季/gu, (m, n: string) => {
      const season = chineseNumber(n);
      return season === null ? m : ` ${pad(season)} `;
    })
    .replace(/\s{2,}/g, " ")
    .trim();
}

// Latin script includes accented letters ("Légendes" is not another script)
const LATIN_WORD = /^[\p{Script=Latin}\p{M}0-9'’&:!,.-]+$/u;
const HAS_LETTER = /\p{L}/u;
const NON_LATIN_LETTER = /(?=\p{L})\P{Script=Latin}/u;

/**
 * The English part of a mixed-script title (the longest run of Latin words with at least two
 * letters), else the title as it is.
 */
export function englishTitle(title: string): string {
  if (!NON_LATIN_LETTER.test(title)) return title;
  let best: string[] = [];
  let run: string[] = [];
  for (const word of title.split(/\s+/)) {
    if (LATIN_WORD.test(word)) {
      run.push(word);
      continue;
    }
    if (run.length > best.length) best = run;
    run = [];
  }
  if (run.length > best.length) best = run;
  const text = best.join(" ");
  return (text.match(/[A-Za-z]/g)?.length ?? 0) >= 2 ? text : title;
}

/** lowercase letters and digits of any script, single-spaced */
export function foldTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** FNV-1a of the folded title, for keys of titles without Latin letters */
export function titleHash(title: string): string {
  let h = 0x811c9dc5;
  for (const ch of foldTitle(title)) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export const hasLetters = (s: string) => HAS_LETTER.test(s);
