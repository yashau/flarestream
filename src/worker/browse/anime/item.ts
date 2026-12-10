/**
 * One anime from any service (Kitsu, MyAnimeList), normalised, and its catalog
 * preview. The preview id is the one most stream addons understand: "kitsu:<id>" when the
 * Kitsu id is known, else "mal:<id>".
 */
import type { BrowseType } from "@shared/browse.ts";
import type { MetaPreview } from "../types.ts";

/** series: TV, TV short, ONA; special: OVA, special, TV special; other: music, PV, unknown */
export type AnimeKind = "movie" | "series" | "special" | "other";

export interface AnimeItem {
  kitsuId: number | null;
  malId: number | null;
  /** the shown title: English when the service has one */
  title: string;
  /** every other title the service knows (romaji, Japanese, synonyms), for search matching */
  titles?: string[];
  kind: AnimeKind;
  poster?: string;
  background?: string;
  description?: string;
  year?: number | null;
  genres?: string[];
  /** the service has no English title: the shown one is romaji (MyAnimeList may have one) */
  romaji?: boolean;
}

/**
 * The title without a trailing "(<year>)" naming its own start year ("Doraemon (2005)" →
 * "Doraemon"): apps show the year (releaseInfo) after the name themselves.
 */
export function withoutYear(title: string, year: number | null | undefined): string {
  const t = title.trim();
  if (!year) return t;
  const bare = t.replace(new RegExp(`\\s*\\(${year}\\)$`), "").trim();
  return bare || t;
}

export const PAGE_SIZE = 20;

export type Season = "WINTER" | "SPRING" | "SUMMER" | "FALL";

/** The anime season of `now` (UTC), or `offset` seasons later. */
export function seasonOf(now: number, offset = 0): { season: Season; year: number } {
  const d = new Date(now);
  const index = Math.floor(d.getUTCMonth() / 3) + offset;
  const year = d.getUTCFullYear() + Math.floor(index / 4);
  const seasons: Season[] = ["WINTER", "SPRING", "SUMMER", "FALL"];
  return { season: seasons[((index % 4) + 4) % 4] as Season, year };
}

/** "kitsu:1" / "mal:1" (null: no usable id) */
export function animeId(a: Pick<AnimeItem, "kitsuId" | "malId">): string | null {
  if (a.kitsuId) return `kitsu:${a.kitsuId}`;
  if (a.malId) return `mal:${a.malId}`;
  return null;
}

/** Whether an item belongs in a catalog of `type` (search also lists specials as series). */
export function fitsType(kind: AnimeKind, type: BrowseType, search = false): boolean {
  if (type === "movie") return kind === "movie";
  return kind === "series" || (search && kind === "special");
}

/** " your name " from "Your Name.": lower case, no accents, words between spaces. */
function words(s: string): string {
  const w = s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return ` ${w} `;
}

/**
 * Whether an item answers a search: one of its titles holds every word of the query, each at
 * the start of a word ("your name" finds "Your Name.", not "Bleach: Memories of Nobody").
 */
export function matchesQuery(a: Pick<AnimeItem, "title" | "titles">, query: string): boolean {
  const parts = words(query).trim().split(" ").filter(Boolean);
  if (parts.length === 0) return true;
  return [a.title, ...(a.titles ?? [])].some((t) => {
    const w = words(t);
    return parts.every((p) => w.includes(` ${p}`));
  });
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  "#039": "'",
  nbsp: " ",
};

/** Plain text from the services' light HTML / markdown descriptions. */
export function plainText(s: string | null | undefined): string | undefined {
  if (!s) return undefined;
  const out = s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#?\w+);/g, (m, e: string) => ENTITIES[e.toLowerCase()] ?? m)
    .replace(/~!|!~/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return out || undefined;
}

export function yearOf(date: string | null | undefined): number | null {
  const y = Number(String(date ?? "").slice(0, 4));
  return Number.isInteger(y) && y > 1900 ? y : null;
}

/** A positive integer id, else null. */
export function idNum(v: unknown): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function toPreview(a: AnimeItem, type: BrowseType): MetaPreview | null {
  const id = animeId(a);
  if (!id || !a.title) return null;
  return {
    id,
    type,
    name: withoutYear(a.title, a.year),
    ...(a.poster ? { poster: a.poster, posterShape: "poster" as const } : {}),
    ...(a.background ? { background: a.background } : {}),
    ...(a.description ? { description: a.description } : {}),
    ...(a.year ? { releaseInfo: String(a.year) } : {}),
    ...(a.genres?.length ? { genres: a.genres } : {}),
  };
}

/** Previews of a page's items that fit the catalog type, one per id. */
export function toPreviews(items: AnimeItem[], type: BrowseType, search = false): MetaPreview[] {
  const seen = new Set<string>();
  const out: MetaPreview[] = [];
  for (const a of items) {
    if (!fitsType(a.kind, type, search)) continue;
    const p = toPreview(a, type);
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}
