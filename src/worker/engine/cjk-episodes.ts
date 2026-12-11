/**
 * Chinese / Japanese / Korean season and episode markers in release names:
 * - season: 第四季, 第2季, 第1-3季, 第2シーズン, 시즌4 / 시즌 4
 * - episodes: 第08集, 第01-03集, 第01集-第03集, 第五話, 第12话, 1-3화, 제5화, 第十二集
 * - in-progress packs: 更新至第05集 / 更至05集 (episodes 1 to 5)
 * - whole season: 全8集 / 共8集 ("all / in total 8 episodes"), 全集
 *
 * Sites put these next to a Latin release name ("侠探杰克.第四季[第01-03集].Reacher.S04…"),
 * where they are often the only statement of which episodes a pack holds. Numbers may be
 * ASCII or full-width digits, or Chinese numerals up to 999.
 */
import { intRange, uniqueSorted } from "./text.ts";

export interface CjkSeries {
  seasons: number[];
  episodes: number[];
  /** "全8集" / "全集": every episode (of the stated season, or of the show) */
  complete: boolean;
  /** where the first marker at or after `start` begins; -1 when none */
  index: number;
}

const HAN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  兩: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

/** "12", "１２", "十二", "二十三", "一百" -> number; null when unreadable */
export function cjkNumber(token: string): number | null {
  const ascii = token.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  if (/^\d+$/.test(ascii)) return Number(ascii);
  // positional digits without 十 / 百 ("一二" is not a number we read)
  if (!/[十百]/.test(ascii)) return ascii.length === 1 ? (HAN_DIGITS[ascii] ?? null) : null;
  let total = 0;
  let digit: number | null = null;
  for (const ch of ascii) {
    if (ch === "十" || ch === "百") {
      total += (digit ?? 1) * (ch === "十" ? 10 : 100);
      digit = null;
    } else if (HAN_DIGITS[ch] !== undefined) {
      digit = HAN_DIGITS[ch] ?? null;
    } else {
      return null;
    }
  }
  return total + (digit ?? 0);
}

/** a number: ASCII / full-width digits or Chinese numerals */
const N = "([0-9０-９]{1,4}|[零〇一二两兩三四五六七八九十百]{1,5})";
/** "第" (Chinese / Japanese) or "제" (Korean) before an ordinal */
const ORD = "(?:第|제)";
const TO = "\\s?[-~～〜至到]\\s?";
const EP_WORD = "[集话話화회]";

// 第四季, 第1-3季, 第2シーズン, 시즌 4, 시즌1-2
const SEASON = new RegExp(
  `${ORD}\\s?${N}(?:${TO}${ORD}?\\s?${N})?\\s?(?:季|シーズン)|시즌\\s?${N}(?:${TO}${N})?`,
  "g",
);
// 更新至第05集, 更至05集, 更新到12话: episodes 1 .. N so far
const UPDATED_TO = new RegExp(`更新?[至到]\\s?${ORD}?\\s?${N}\\s?${EP_WORD}`, "g");
// 全8集, 共 8 集, 全集
const ALL_EPISODES = new RegExp(`[全共]\\s?(?:${N}\\s?)?${EP_WORD}`, "g");
// 第08集, 第01-03集, 第01集-第03集, 1-3화
const EPISODES = new RegExp(
  `(?<![0-9０-９])${ORD}?\\s?${N}\\s?(?:${EP_WORD}\\s?)?(?:${TO}${ORD}?\\s?${N}\\s?)?${EP_WORD}`,
  "g",
);

function numbers(first: string | undefined, last: string | undefined, maxSpan: number): number[] {
  const a = first !== undefined ? cjkNumber(first) : null;
  if (a === null) return [];
  const b = last !== undefined ? cjkNumber(last) : null;
  return b === null ? [a] : intRange(a, b, maxSpan);
}

/** Season / episode markers of a CJK name (read from the whole name; `start` only bounds `index`). */
export function parseCjkSeries(name: string, start = 0): CjkSeries {
  let index = -1;
  const seen = (at: number) => {
    if (at >= start && (index < 0 || at < index)) index = at;
  };

  const seasons: number[] = [];
  for (const m of name.matchAll(SEASON)) {
    seasons.push(...numbers(m[1] ?? m[3], m[2] ?? m[4], 60));
    seen(m.index);
  }

  const episodes: number[] = [];
  /** spans already read: the "8集" of "全 8 集" or the "05集" of "更至05集" is no episode */
  const taken: [number, number][] = [];
  for (const m of name.matchAll(UPDATED_TO)) {
    const last = cjkNumber(m[1] ?? "");
    if (last !== null && last > 0) episodes.push(...intRange(1, last));
    taken.push([m.index, m.index + m[0].length]);
    seen(m.index);
  }
  let complete = false;
  for (const m of name.matchAll(ALL_EPISODES)) {
    complete = true;
    taken.push([m.index, m.index + m[0].length]);
    seen(m.index);
  }
  for (const m of name.matchAll(EPISODES)) {
    if (taken.some(([from, to]) => m.index >= from && m.index < to)) continue;
    episodes.push(...numbers(m[1], m[2], 300));
    seen(m.index);
  }
  return {
    seasons: uniqueSorted(seasons),
    episodes: uniqueSorted(episodes),
    complete: complete && episodes.length === 0,
    index,
  };
}
