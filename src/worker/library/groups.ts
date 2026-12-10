/**
 * Debrid library → catalog groups (pure). Each finished torrent's name is cleaned
 * (library/names.ts) and parsed with the engine's release parser; torrents of the same title
 * (and, for movies, the same year) form one group, newest first. A group's key is also its
 * FlareStream id ("fslib:<key>") while it isn't mapped to an IMDb id. Torrents without a
 * video file, and hash-named ones without a video name to read, are left out.
 */
import type { MediaType, ParsedRelease } from "../core/types.ts";
import type { LibraryItem } from "../sources/debrid-library.ts";
import { normalizeTitle } from "../sources/merge.ts";
import { englishTitle, foldTitle, hasLetters, nameForParsing, titleHash } from "./names.ts";

export const FSLIB_PREFIX = "fslib:";

export interface LibraryEntry {
  item: LibraryItem;
  parsed: ParsedRelease;
}

export interface LibraryGroup {
  /** [a-z0-9.-]+, stable for the same parsed title (+ movie year) */
  key: string;
  type: MediaType;
  /** title as parsed from the newest torrent */
  title: string;
  year: number | null;
  /** newest first */
  entries: LibraryEntry[];
  /** ms since epoch of the newest torrent; 0 = unknown */
  added: number;
  /** list position of the newest torrent (ties and unknown dates keep the provider's order) */
  order: number;
}

export function typeOf(p: ParsedRelease): MediaType {
  return p.seasons.length > 0 || p.episodes.length > 0 || p.isPack || p.isComplete
    ? "series"
    : "movie";
}

/** the parsed type, or series when the files are episodes ("Show 2026" holding S01E01…) */
export function itemType(item: LibraryItem, p: ParsedRelease): MediaType {
  if (typeOf(p) === "series") return "series";
  return item.episodic === true ? "series" : "movie";
}

function slug(title: string): string {
  return normalizeTitle(title).replace(/ /g, "-").slice(0, 80);
}

/**
 * "the-matrix.1999" (movies), "breaking-bad" (series); "u-<hash of the title>" for titles
 * without Latin letters; "h.<info hash>" when the title is unusable
 */
export function groupKey(type: MediaType, p: ParsedRelease, hash: string): string {
  const s = slug(p.title) || (hasLetters(p.title) ? `u-${titleHash(p.title)}` : "");
  if (!s) return `h.${hash}`;
  return type === "movie" && p.year !== null ? `${s}.${p.year}` : s;
}

const addedMs = (i: LibraryItem) => {
  const ms = i.added ? Date.parse(i.added) : Number.NaN;
  return Number.isFinite(ms) ? ms : 0;
};

/** newest first; unknown dates after known ones, then in the provider's order */
export function compareGroups(a: LibraryGroup, b: LibraryGroup): number {
  return b.added - a.added || a.order - b.order;
}

/** the item parsed from its cleaned name, English title kept; null = left out */
export function parseItem(
  item: LibraryItem,
  parse: (name: string) => ParsedRelease,
): ParsedRelease | null {
  if (item.videos === 0) return null;
  const name = nameForParsing(item);
  if (name === null) return null;
  const parsed = parse(name);
  if (parsed.isExtra) return null;
  return { ...parsed, title: englishTitle(parsed.title) };
}

function absorb(into: LibraryGroup, g: LibraryGroup): void {
  into.entries.push(...g.entries);
  into.year ??= g.year;
  if (g.added > into.added) Object.assign(into, { added: g.added, order: g.order });
}

/** a movie group without a year joins the one group of the same title that has a year */
function mergeYearless(groups: LibraryGroup[]): LibraryGroup[] {
  const yeared = new Map<string, LibraryGroup[]>();
  for (const g of groups) {
    if (g.type !== "movie" || g.year === null) continue;
    const base = g.key.replace(/\.\d{4}$/, "");
    yeared.set(base, [...(yeared.get(base) ?? []), g]);
  }
  return groups.filter((g) => {
    if (g.type !== "movie" || g.year !== null) return true;
    const only = yeared.get(g.key);
    if (only?.length !== 1) return true;
    absorb(only[0] as LibraryGroup, g);
    return false;
  });
}

/**
 * A "movie" whose every torrent holds several videos, titled like a series in the library,
 * is a season folder of that series ("Neagley 2026" next to "Neagley S01").
 */
function mergeFoldersIntoSeries(groups: LibraryGroup[]): LibraryGroup[] {
  const series = new Map<string, LibraryGroup>();
  for (const g of groups) if (g.type === "series") series.set(foldTitle(g.title), g);
  return groups.filter((g) => {
    if (g.type !== "movie" || !g.entries.every((e) => (e.item.videos ?? 0) >= 2)) return true;
    const show = series.get(foldTitle(g.title));
    if (!show) return true;
    absorb(show, g);
    return false;
  });
}

export function groupLibrary(
  items: readonly LibraryItem[],
  parse: (name: string) => ParsedRelease,
): LibraryGroup[] {
  const byKey = new Map<string, LibraryGroup>();
  items.forEach((item, order) => {
    const parsed = parseItem(item, parse);
    if (!parsed) return;
    const type = itemType(item, parsed);
    const key = groupKey(type, parsed, item.hash);
    const id = `${type}:${key}`;
    const entry = { item, parsed };
    const added = addedMs(item);
    const g = byKey.get(id);
    if (!g) {
      byKey.set(id, {
        key,
        type,
        title: parsed.title,
        year: parsed.year,
        entries: [entry],
        added,
        order,
      });
      return;
    }
    g.entries.push(entry);
    g.year ??= parsed.year;
    if (added > g.added) Object.assign(g, { added, title: parsed.title, order });
  });
  const groups = mergeFoldersIntoSeries(mergeYearless([...byKey.values()]));
  for (const g of groups) {
    g.entries.sort((a, b) => addedMs(b.item) - addedMs(a.item));
  }
  return groups.sort(compareGroups);
}

/** every word of the query appears in the text (folded, any script) */
export function matchesQuery(text: string, query: string): boolean {
  const words = foldTitle(query).split(" ").filter(Boolean);
  if (words.length === 0) return true;
  const hay = ` ${foldTitle(text)} `;
  return words.every((w) => hay.includes(` ${w}`));
}
