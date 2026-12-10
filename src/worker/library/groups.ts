/**
 * Debrid library → catalog groups (pure). Each finished torrent is parsed with the engine's
 * release parser; torrents of the same title (and, for movies, the same year) form one group,
 * newest first. A group's key is also its FlareStream id ("fslib:<key>") while it isn't
 * mapped to an IMDb id.
 */
import type { MediaType, ParsedRelease } from "../core/types.ts";
import type { LibraryItem } from "../sources/debrid-library.ts";
import { normalizeTitle } from "../sources/merge.ts";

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

function slug(title: string): string {
  return normalizeTitle(title).replace(/ /g, "-").slice(0, 80);
}

/** "the-matrix.1999" (movies), "breaking-bad" (series); "h.<hash>" when the title is unusable */
export function groupKey(type: MediaType, p: ParsedRelease, hash: string): string {
  const s = slug(p.title);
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

export function groupLibrary(
  items: readonly LibraryItem[],
  parse: (name: string) => ParsedRelease,
): LibraryGroup[] {
  const byKey = new Map<string, LibraryGroup>();
  items.forEach((item, order) => {
    const parsed = parse(item.name);
    if (parsed.isExtra) return;
    const type = typeOf(parsed);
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
  const groups = [...byKey.values()];
  for (const g of groups) {
    g.entries.sort((a, b) => addedMs(b.item) - addedMs(a.item));
  }
  return groups.sort(compareGroups);
}

/** every word of the query appears in the text (normalised) */
export function matchesQuery(text: string, query: string): boolean {
  const words = normalizeTitle(query).split(" ").filter(Boolean);
  if (words.length === 0) return true;
  const hay = ` ${normalizeTitle(text)} `;
  return words.every((w) => hay.includes(` ${w}`));
}
