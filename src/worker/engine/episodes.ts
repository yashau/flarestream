/**
 * Season / episode / pack detection for release names.
 *
 * Input is the normalised name (`.`/`_` -> space, positions preserved). Rules are tried in
 * priority order; the first rule that matches (at or after `start`) decides seasons/episodes.
 * "Complete series" phrasing is detected independently. Each result carries the index where
 * the series marker starts so the title parser knows where the show name ends.
 */
import { intRange, uniqueSorted } from "./text.ts";

export interface SeriesInfo {
  seasons: number[];
  episodes: number[];
  isPack: boolean;
  isComplete: boolean;
  /** index in the name where the first series marker starts; -1 when none */
  index: number;
  /** YYYY-MM-DD for date-named daily-show episodes, else null */
  airDate: string | null;
}

/** Episode-only names (no season) such as anime "Show - 05" are assumed to be this season. */
export const EPISODE_ONLY_ASSUMED_SEASON = 1;

interface RuleHit {
  index: number;
  seasons: number[];
  episodes: number[];
  airDate?: string;
}

type Rule = (name: string, start: number) => RuleHit | null;

function execFrom(re: RegExp, name: string, start: number): RegExpExecArray | null {
  re.lastIndex = start;
  return re.exec(name);
}

/** Parse "-05", "E06", " E07", "-S01E08" continuation tokens after a first episode number. */
function continuation(first: number, tail: string): number[] {
  const out = [first];
  let prev = first;
  for (const tok of tail.matchAll(/(-)?\s*(?:s\d{1,3}\s?)?[ex]?(\d{1,4})/gi)) {
    const n = Number(tok[2]);
    // "S01E02-2019" style garbage: stop at the first implausible continuation
    if (n < prev || n - prev > 300) break;
    if (tok[1]) out.push(...intRange(prev, n));
    else out.push(n);
    prev = n;
  }
  return out;
}

const NUM_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function num(token: string): number {
  return NUM_WORDS[token.toLowerCase()] ?? Number(token);
}

/** Expand "1-4", "1, 2 & 3", "1 to 3" lists of season numbers (separators decide range vs list). */
function numberList(first: number, tail: string): number[] {
  const out = [first];
  let prev = first;
  for (const tok of tail.matchAll(/\s*(-|~|to|thru|through)?[^\d]*?(\d{1,2})/gi)) {
    const n = Number(tok[2]);
    if (tok[1]) out.push(...intRange(prev, n, 60));
    else out.push(n);
    prev = n;
  }
  return out;
}

// S01E02, S01E02E03, S01E02-E05, S01E02-05, S01 E02, S01E02-S01E03
const SXE =
  /(?<![A-Za-z0-9])s(\d{1,3}) ?-? ?e(\d{1,4})((?:(?: ?- ?| ?)(?:s\d{1,3} ?)?e\d{1,4}|-\d{1,4}(?![\dpi]))*)(?!\d)/gi;
const ruleSxE: Rule = (name, start) => {
  const m = execFrom(SXE, name, start);
  if (!m) return null;
  return {
    index: m.index,
    seasons: [Number(m[1])],
    episodes: continuation(Number(m[2]), m[3] ?? ""),
  };
};

// 1x02, 1x02-03, 1x02x03 (never 1920x1080: no digit may precede the season)
const NXN = /(?<![A-Za-z0-9])(\d{1,2})x(\d{2,3})((?:[x-]\d{2,3}(?![\dp]))*)(?![A-Za-z0-9])/gi;
const ruleNxN: Rule = (name, start) => {
  const m = execFrom(NXN, name, start);
  if (!m) return null;
  return {
    index: m.index,
    seasons: [Number(m[1])],
    episodes: continuation(Number(m[2]), m[3] ?? ""),
  };
};

// Spanish scene "Cap.101" = S01E01
const CAP = /(?<![A-Za-z0-9])cap(?:itulo)? ?(\d{1,2})(\d{2})(?!\d)/gi;
const ruleCap: Rule = (name, start) => {
  const m = execFrom(CAP, name, start);
  return m ? { index: m.index, seasons: [Number(m[1])], episodes: [Number(m[2])] } : null;
};

// Anime season + episode with a dash: "Show S2 - 05", "Show Season 2 - 05 [1080p]"
const SEASON_DASH = /(?<![A-Za-z0-9])(?:s|season ?)(\d{1,2}) - (\d{2,4})(?:v\d)?(?=$| |\[|\()/gi;
const ruleSeasonDash: Rule = (name, start) => {
  const m = execFrom(SEASON_DASH, name, start);
  return m ? { index: m.index, seasons: [Number(m[1])], episodes: [Number(m[2])] } : null;
};

const SEASON_WORD = "seasons?|saisons?|temporadas?|stagion[ei]|staffeln?|series";
const NUMBER_WORD = `\\d{1,2}|${Object.keys(NUM_WORDS).join("|")}`;
// Season 1, Seasons 1-4, Season 1 & 2, Season 2 Episode 5, Complete Season 3, Saison 2
const SEASON_PHRASE = new RegExp(
  `(?<![A-Za-z0-9])(?:the )?(?:complete )?(?:${SEASON_WORD}) ?(${NUMBER_WORD})(?![A-Za-z0-9])` +
    `((?: ?(?:-|~|to|thru|through|&|and|,|\\+) ?(?:(?:${SEASON_WORD}) )?\\d{1,2}(?!\\d))*)` +
    `(?: ?(?:episodes?|ep|e) ?(\\d{1,4})(?: ?(?:-|~|to) ?(?:ep?)?(\\d{1,4}))?(?!\\d))?`,
  "gi",
);
const ruleSeasonPhrase: Rule = (name, start) => {
  const m = execFrom(SEASON_PHRASE, name, start);
  if (!m) return null;
  const seasons = numberList(num(m[1] ?? "0"), m[2] ?? "");
  let episodes: number[] = [];
  if (m[3]) episodes = m[4] ? intRange(Number(m[3]), Number(m[4])) : [Number(m[3])];
  return { index: m.index, seasons, episodes };
};

// 1st Season, 2nd Season
// ... and anime "2nd Season - 05": that season's episode 5
const ORDINAL_SEASON =
  /(?<![A-Za-z0-9])(\d{1,2})(?:st|nd|rd|th) season(?![A-Za-z0-9])(?: - (\d{1,4})(?:v\d)?(?=$| |\[|\())?/gi;
const ruleOrdinal: Rule = (name, start) => {
  const m = execFrom(ORDINAL_SEASON, name, start);
  if (!m) return null;
  return { index: m.index, seasons: [Number(m[1])], episodes: m[2] ? [Number(m[2])] : [] };
};

// S01-S03, S1-3, S01 to S04
const S_RANGE = /(?<![A-Za-z0-9])s(\d{1,2}) ?(?:-|~|to) ?s?(\d{1,2})(?![A-Za-z0-9])/gi;
const ruleSRange: Rule = (name, start) => {
  const m = execFrom(S_RANGE, name, start);
  if (!m) return null;
  return { index: m.index, seasons: intRange(Number(m[1]), Number(m[2]), 60), episodes: [] };
};

// S01 S02 S03, S01, S02 & S03 (dots were normalised to spaces)
const S_LIST =
  /(?<![A-Za-z0-9])s(\d{1,2})((?:(?: ?[,&+] ?| and | )s\d{1,2}(?![A-Za-z0-9]))+)(?![A-Za-z0-9])/gi;
const ruleSList: Rule = (name, start) => {
  const m = execFrom(S_LIST, name, start);
  if (!m) return null;
  const rest = [...(m[2] ?? "").matchAll(/s(\d{1,2})/gi)].map((x) => Number(x[1]));
  return { index: m.index, seasons: [Number(m[1]), ...rest], episodes: [] };
};

// S01 (season pack, incl. "S01 Part 2")
const S_SINGLE = /(?<![A-Za-z0-9])s(\d{1,2})(?![A-Za-z0-9])/gi;
const ruleSSingle: Rule = (name, start) => {
  const m = execFrom(S_SINGLE, name, start);
  return m ? { index: m.index, seasons: [Number(m[1])], episodes: [] } : null;
};

// E05, Ep 05, Episode 5, E01-E12 (no season)
const EP_ONLY =
  /(?<![A-Za-z0-9])(?:episodes?|ep|e) ?(\d{1,4})(?: ?(?:-|~|to) ?(?:episodes?|ep|e)? ?(\d{1,4}))?(?![A-Za-z0-9])/gi;
const ruleEpOnly: Rule = (name, start) => {
  const m = execFrom(EP_ONLY, name, start);
  if (!m) return null;
  const first = Number(m[1]);
  return { index: m.index, seasons: [], episodes: m[2] ? intRange(first, Number(m[2])) : [first] };
};

const looksLikeYear = (s: string) => s.length === 4 && /^(?:19|20)\d\d$/.test(s);

// Anime: "[Group] Title - 05 [1080p]", "Title - 105v2", "Title - 01 ~ 12"
const ANIME_DASH = / - (\d{1,4})(?:v\d)?(?: ?(?:-|~) ?(\d{1,4})(?:v\d)?)?(?=$| |\[|\()/g;
const ruleAnimeDash: Rule = (name, start) => {
  ANIME_DASH.lastIndex = start;
  for (let m = ANIME_DASH.exec(name); m; m = ANIME_DASH.exec(name)) {
    const a = m[1] ?? "";
    if (looksLikeYear(a)) continue;
    const first = Number(a);
    return {
      index: m.index,
      seasons: [],
      episodes: m[2] ? intRange(first, Number(m[2])) : [first],
    };
  }
  return null;
};

// Anime batch: "(01-12)", "[01~26]"
const ANIME_BATCH = /[[(](\d{1,3}) ?[-~] ?(\d{1,3})[\])]/g;
const ruleAnimeBatch: Rule = (name, start) => {
  const m = execFrom(ANIME_BATCH, name, start);
  if (!m) return null;
  return { index: m.index, seasons: [], episodes: intRange(Number(m[1]), Number(m[2])) };
};

// Daily shows: "Show 2024 01 15" (dots normalised), "Show 2024-01-15", "Show 15 01 2024"
const DATE_YMD =
  /(?<![A-Za-z0-9])((?:19|20)\d{2})[ -](0[1-9]|1[0-2])[ -](0[1-9]|[12]\d|3[01])(?![A-Za-z0-9])/g;
const DATE_DMY =
  /(?<![A-Za-z0-9])(0[1-9]|[12]\d|3[01])[ -](0[1-9]|1[0-2])[ -]((?:19|20)\d{2})(?![A-Za-z0-9])/g;

/** Only real calendar dates ("2024 02 30" is not one). */
function isoDate(y: string, m: string, d: string): string | null {
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (date.getUTCMonth() !== Number(m) - 1 || date.getUTCDate() !== Number(d)) return null;
  return `${y}-${m}-${d}`;
}

const ruleAirDate: Rule = (name, start) => {
  const ymd = execFrom(DATE_YMD, name, start);
  const dmy = execFrom(DATE_DMY, name, start);
  const pick =
    ymd && (!dmy || ymd.index <= dmy.index)
      ? { index: ymd.index, date: isoDate(ymd[1] ?? "", ymd[2] ?? "", ymd[3] ?? "") }
      : dmy
        ? { index: dmy.index, date: isoDate(dmy[3] ?? "", dmy[2] ?? "", dmy[1] ?? "") }
        : null;
  if (!pick?.date) return null;
  return { index: pick.index, seasons: [], episodes: [], airDate: pick.date };
};

const RULES: Rule[] = [
  ruleSxE,
  ruleNxN,
  ruleCap,
  ruleAirDate,
  ruleSeasonDash,
  ruleSeasonPhrase,
  ruleOrdinal,
  ruleSRange,
  ruleSList,
  ruleSSingle,
  ruleEpOnly,
  ruleAnimeDash,
  ruleAnimeBatch,
];

const COMPLETE_PHRASE =
  /(?<![A-Za-z0-9])(?:the )?(?:complete(?: tv)? (?:series|collection|box ?set)|all seasons|int[eé]grale)(?![A-Za-z0-9])/gi;
/** Bare COMPLETE only in upper case: "A Complete Unknown" is a movie title. */
const COMPLETE_BARE = /(?<![A-Za-z0-9])COMPLETE(?![A-Za-z0-9])/g;
const BATCH = /(?<![A-Za-z0-9])batch(?![A-Za-z0-9])/gi;

export function parseSeries(name: string, start = 0): SeriesInfo {
  let hit: RuleHit | null = null;
  for (const rule of RULES) {
    hit = rule(name, start);
    if (hit) break;
  }
  const seasons = uniqueSorted(hit?.seasons ?? []);
  const episodes = uniqueSorted(hit?.episodes ?? []);
  let index = hit?.index ?? -1;

  const phrase = execFrom(COMPLETE_PHRASE, name, start);
  const bare = execFrom(COMPLETE_BARE, name, start);
  // anime "[Group] Show [Batch]": every episode of that show / cour, numbers not stated
  const batch = execFrom(BATCH, name, start);
  const batchOnly = batch !== null && seasons.length === 0 && episodes.length === 0;
  const isComplete = phrase !== null || (bare !== null && seasons.length === 0) || batchOnly;
  const completeAt =
    phrase?.index ??
    (bare !== null && seasons.length === 0 ? bare.index : batchOnly ? batch.index : -1);
  if (completeAt >= 0 && (index < 0 || completeAt < index)) index = completeAt;

  const isPack = isComplete || (seasons.length > 0 && episodes.length === 0);
  return { seasons, episodes, isPack, isComplete, index, airDate: hit?.airDate ?? null };
}
