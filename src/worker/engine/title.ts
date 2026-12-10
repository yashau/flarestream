/**
 * Release-name parser: splits a torrent/file name into title, year, series info and quality tags.
 *
 * Approach (FlareStream's own): normalise `.`/`_` to spaces keeping positions, strip a leading
 * `[Group]` / site prefix, find the earliest *anchor* (series marker, year, or a strong quality
 * tag) — everything before it is the title, everything after it is the tag region. Tags are
 * only read from the tag region, so titles such as "The French Connection" or "Trailer Park
 * Boys" never leak into languages/extras.
 */
import type { ParsedRelease } from "../core/types.ts";
import { parseSeries } from "./episodes.ts";
import { detectLanguageInfo } from "./languages.ts";
import {
  detectAudio,
  detectChannels,
  detectCodec,
  detectExtra,
  detectResolution,
  detectSource,
  detectVisual,
} from "./tags.ts";
import { stripExtension } from "./text.ts";

/**
 * Latest plausible release year (titles like "Blade Runner 2049" are not years). Read per
 * call, never at module load: on Workers the clock reads the Unix epoch during startup, which
 * made every year after 1972 part of the title ("Braveheart 1995").
 */
export function maxYear(): number {
  return new Date().getUTCFullYear() + 2;
}
const MIN_YEAR = 1900;

/** Tokens that can only belong to the tag region; the first one ends the title. */
const ANCHOR_SOURCES = [
  // resolution
  "\\d{3,4}[pi]",
  "\\d{3,4}x\\d{3,4}",
  "4k",
  "uhd",
  // source
  "(?:bd|uhd)?remux",
  "blu-?ray",
  "bd-?rip",
  "br-?rip",
  "bdmv",
  "web-?dl",
  "web-?rip",
  "webdl",
  "hdtv",
  "pdtv",
  "hd-?rip",
  "dvd-?rip",
  "dvd(?:r|5|9|scr)?",
  "hd-?cam",
  "cam-?rip",
  "hd-?ts",
  "telesync",
  "screener",
  // codec
  "[xh] ?-?26[45]",
  "hevc",
  "av1",
  "xvid",
  "divx",
  // visual
  "hdr(?:10)?(?:\\+|plus)?",
  "dovi",
  "dolby ?vision",
  "10 ?-?bits?",
  // audio
  "aac(?:\\d)?",
  "ac3",
  "e-?ac-?3",
  "ddp?\\d",
  "dd\\+",
  "dts(?:-?hd)?",
  "true-?hd",
  "atmos",
  // release flags
  "proper",
  "repack",
  "rerip",
  "remastered",
  "unrated",
  "uncut",
  "imax",
  "internal",
  "directors? cut",
  "extended(?: cut| edition)?",
  "hybrid",
  "amzn",
  "dsnp",
  "hmax",
  "atvp",
  "pcok",
  "pmtp",
  // language-only scene words (never part of a title)
  "multi(?:-?audio)?",
  "dual-? ?audio",
  "vostfr",
  "truefrench",
  "subfrench",
  "vff",
  "vfq",
];
const ANCHOR_RE = new RegExp(
  `(?<![A-Za-z0-9])(?:${ANCHOR_SOURCES.join("|")})(?![A-Za-z0-9])`,
  "gi",
);
/** Case-sensitive anchors (upper-case only: "Web" is a word, "WEB" is a tag). */
const ANCHOR_CS_RE = /(?<![A-Za-z0-9])(?:WEB|DV|NF|CAM|TS)(?![A-Za-z0-9])/g;
/** A bracket opening after the title ("Title [1080p]", "The Office (US)") ends the title too. */
const BRACKET_RE = /[[({]/g;

const YEAR_RE =
  /(?<![A-Za-z0-9])[([]?((?:19|20)\d{2})(?: ?- ?(?:19|20)\d{2})?[)\]]?(?![A-Za-z0-9]|[x×]\d)/g;

/** "www.Site.org - Title…" or "[ site.com ] Title…" prefixes added by some indexers. */
const SITE_PREFIXES = [
  /^\s*[[(]?\s*www\.[^\s\])]+\s*[\])]?\s*-?\s*/i,
  /^\s*[[(]\s*[a-z0-9-]+\.(?:com|org|net|to|re|mx|lol|cc|me|io|xyz)\s*[\])]\s*-?\s*/i,
];
const LEAD_BRACKET = /^\s*(?:\[([^\]]*)\]|【([^】]*)】)\s*/;
/**
 * A CJK title (with its bracketed notes) in front of the Latin release name, as some sites
 * name torrents: "侠女内莉[全8集][简繁英字幕].Neagley.S01…". Skipped when a Latin title follows
 * (checked by the caller), so the Latin name is the title; the notes still count as tags.
 */
const CJK_LEAD =
  /^(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}　-〿！-｠]+\s*(?:\[[^\]]*\]\s*|【[^】]*】\s*)*)+(?=[A-Za-z])/u;
/** Media-library id tags: "{imdb-tt123}", "{tmdb-5}", "{tvdb-7}" (never part of a name). */
const ID_TAG = /\{\s*(?:imdb|tmdb|tvdb)(?:id)?[-=][^}]*\}/gi;

const GROUP_RE = /-([^\s\-.[\]()]{2,})(?:\s*\[[^\]]*\])*\s*$/;
const NOT_A_GROUP =
  /^(?:dl|rip|hd|ma|x|subs?|esub|dub(?:bed)?|audio|\d{3,4}[pi]|[xh]26[45]|hevc|avc|aac|ac3|dts|sdh|hdr|dv|web|cam|ts|sample|\d+)$/i;

function firstIndex(re: RegExp, s: string, from: number): number {
  re.lastIndex = from;
  const m = re.exec(s);
  return m ? m.index : -1;
}

function minIndex(...values: number[]): number {
  const valid = values.filter((v) => v >= 0);
  return valid.length ? Math.min(...valid) : -1;
}

function cleanTitle(raw: string): string {
  return raw
    .replace(/[[\](){}【】]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-:,]+|[\s\-:,+]+$/g, "")
    .trim();
}

interface YearPick {
  year: number | null;
  /** index where the chosen year starts, if it bounds the title */
  index: number;
}

/**
 * The year is the last plausible year before the first anchor that is not the very first token
 * ("2001 A Space Odyssey 1968" -> 1968, "1917 2019" -> 2019, "2012" alone is a title).
 * With no year before the anchor, the first year after it is used (it does not bound the title).
 */
function pickYear(norm: string, start: number, limit: number): YearPick {
  const before: { year: number; index: number }[] = [];
  let after: number | null = null;
  const max = maxYear();
  YEAR_RE.lastIndex = start;
  for (const m of norm.matchAll(YEAR_RE)) {
    if (m.index < start) continue;
    const year = Number(m[1]);
    if (year < MIN_YEAR || year > max) continue;
    const firstToken = norm.slice(start, m.index).trim() === "";
    if (limit >= 0 && m.index >= limit) {
      after ??= year;
      continue;
    }
    if (!firstToken) before.push({ year, index: m.index });
  }
  const last = before[before.length - 1];
  if (last) return last;
  return { year: after, index: -1 };
}

function extractGroup(raw: string, titleEnd: number): { group: string | null; index: number } {
  if (titleEnd < 0) return { group: null, index: -1 };
  const m = GROUP_RE.exec(raw);
  const name = m?.[1] ?? "";
  // "…WEB-DL.ITA-ENG": a trailing language tag is not a release group
  const isLanguage = detectLanguageInfo(name).audio.length > 0;
  if (!m || m.index < titleEnd || NOT_A_GROUP.test(name) || isLanguage) {
    return { group: null, index: -1 };
  }
  return { group: name, index: m.index };
}

/** Where the title ends when it starts at `start`: the first series marker, tag or bracket. */
function titleLimit(norm: string, start: number): number {
  return minIndex(
    parseSeries(norm, start).index,
    firstIndex(ANCHOR_RE, norm, start),
    firstIndex(ANCHOR_CS_RE, norm, start),
    firstIndex(BRACKET_RE, norm, start + 1),
  );
}

export function parseRelease(name: string): ParsedRelease {
  let raw = stripExtension(name.trim())
    .replace(ID_TAG, (tag) => " ".repeat(tag.length))
    .replace(/\s+$/, "");
  for (const re of SITE_PREFIXES) raw = raw.replace(re, (prefix) => " ".repeat(prefix.length));
  const norm = raw.replace(/[._]/g, " ");

  // leading "[Group]" (anime) — remembered as group, tags inside still count
  let start = 0;
  let leadGroup: string | null = null;
  let leadTags = "";
  for (let m = LEAD_BRACKET.exec(norm.slice(start)); m; m = LEAD_BRACKET.exec(norm.slice(start))) {
    const inner = (m[1] ?? m[2] ?? "").trim();
    if (detectResolution(inner) === "unknown" && leadGroup === null && inner !== "") {
      leadGroup = raw
        .slice(start, start + m[0].length)
        .replace(/^\s*[[【]|[\]】]\s*$/g, "")
        .trim();
    } else {
      leadTags += ` ${inner}`;
    }
    start += m[0].length;
  }
  while (start < norm.length && norm[start] === " ") start++;
  const cjk = CJK_LEAD.exec(norm.slice(start));
  if (cjk) {
    const latin = start + cjk[0].length;
    // only when a Latin title follows (not straight away a season marker or a tag)
    if (titleLimit(norm, latin) !== latin) {
      leadTags += ` ${cjk[0]}`;
      start = latin;
    }
  }

  const series = parseSeries(norm, start);
  const anchor = minIndex(
    firstIndex(ANCHOR_RE, norm, start),
    firstIndex(ANCHOR_CS_RE, norm, start),
    firstIndex(BRACKET_RE, norm, start + 1),
  );
  const limit = minIndex(series.index, anchor);
  const yearPick = pickYear(norm, start, limit);
  const titleEnd = minIndex(limit, yearPick.index);

  const { group: tailGroup, index: groupIndex } = extractGroup(raw, titleEnd);
  const tagEnd = groupIndex >= 0 ? groupIndex : norm.length;
  const region = titleEnd >= 0 ? `${norm.slice(titleEnd, tagEnd)} ${leadTags}` : leadTags;
  const rawRegion = titleEnd >= 0 ? `${raw.slice(titleEnd, tagEnd)} ${leadTags}` : leadTags;

  const title = cleanTitle(norm.slice(start, titleEnd >= 0 ? titleEnd : norm.length));
  const group = tailGroup ?? leadGroup;
  const lang = detectLanguageInfo(region, name);
  const hasSeriesInfo =
    series.seasons.length > 0 ||
    series.episodes.length > 0 ||
    series.isComplete ||
    series.airDate !== null;
  return {
    title,
    // a daily-show date is not the show's year; only a year before the date counts
    year: series.airDate !== null && yearPick.index < 0 ? null : yearPick.year,
    resolution: detectResolution(region),
    source: detectSource(region),
    codec: detectCodec(region),
    visual: detectVisual(region),
    audio: detectAudio(region),
    channels: detectChannels(rawRegion),
    languages: lang.audio,
    subtitles: lang.subtitles,
    ...(lang.dubbed ? { dubbed: true } : {}),
    seasons: series.seasons,
    episodes: series.episodes,
    isPack: series.isPack,
    isComplete: series.isComplete,
    group,
    isExtra: detectExtra(region, title, hasSeriesInfo),
    airDate: series.airDate,
  };
}
