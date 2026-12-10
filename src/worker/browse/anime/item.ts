/**
 * One anime from any service (AniList, Kitsu, MyAnimeList / Jikan), normalised, and its
 * catalog preview. The preview id is the one most stream addons understand: "kitsu:<id>"
 * when the Kitsu id is known, else "mal:<id>", else "anilist:<id>".
 */
import type { BrowseType } from "@shared/browse.ts";
import type { MetaPreview } from "../types.ts";

/** series: TV, TV short, ONA; special: OVA, special, TV special; other: music, PV, unknown */
export type AnimeKind = "movie" | "series" | "special" | "other";

export interface AnimeItem {
  kitsuId: number | null;
  malId: number | null;
  anilistId: number | null;
  title: string;
  kind: AnimeKind;
  poster?: string;
  background?: string;
  description?: string;
  year?: number | null;
  genres?: string[];
}

export const PAGE_SIZE = 20;

/** "kitsu:1" / "mal:1" / "anilist:1" (null: no usable id) */
export function animeId(a: Pick<AnimeItem, "kitsuId" | "malId" | "anilistId">): string | null {
  if (a.kitsuId) return `kitsu:${a.kitsuId}`;
  if (a.malId) return `mal:${a.malId}`;
  if (a.anilistId) return `anilist:${a.anilistId}`;
  return null;
}

/** Whether an item belongs in a catalog of `type` (search also lists specials as series). */
export function fitsType(kind: AnimeKind, type: BrowseType, search = false): boolean {
  if (type === "movie") return kind === "movie";
  return kind === "series" || (search && kind === "special");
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
    name: a.title,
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
