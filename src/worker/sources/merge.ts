/**
 * Dedupe across sources.
 *
 * 1. mergeSourceResults: one result per info hash (lowercase hex, also taken from the magnet's
 *    btih, hex or base32). Fields are merged: the highest seeders, a known size over an
 *    unknown one, the most informative title (the parse that recognises the most fields),
 *    and the union of the sources that returned it (`origins`). Results whose hash is still
 *    unknown are keyed by title + size until hash resolution.
 * 2. collapseSameRelease (COLLAPSE_SAME_RELEASE): different hashes that are the same release,
 *    i.e. identical normalised title AND identical size, become one candidate (the cached
 *    one, else the most seeded). Releases of different episodes or packs differ in title,
 *    so they never collapse.
 */
import type { SourceResult } from "../core/types.ts";
import { infoHashFromMagnet, normalizeInfoHash } from "./infohash.ts";

/** second dedupe pass across different hashes of the same release (title + exact size) */
export const COLLAPSE_SAME_RELEASE = true;

export interface SourceBatch {
  /** source display name, recorded in `origins` */
  source: string;
  results: SourceResult[];
}

/** higher = the title tells more (resolution, source, codec, group, ...) */
export type TitleScore = (title: string) => number;

export function resultHash(r: SourceResult): string | null {
  return normalizeInfoHash(r.infoHash) ?? infoHashFromMagnet(r.magnet);
}

const addOrigin = (list: string[], name: string) => (list.includes(name) ? list : [...list, name]);

export function mergeSourceResults(batches: SourceBatch[], score: TitleScore): SourceResult[] {
  const byKey = new Map<string, { r: SourceResult; score: number }>();
  for (const { source, results } of batches) {
    for (const raw of results) {
      const hash = resultHash(raw);
      const r: SourceResult = {
        ...raw,
        infoHash: hash,
        origins: (raw.origins ?? []).reduce(addOrigin, [source]),
      };
      const key = hash ? `h:${hash}` : `t:${r.title.toLowerCase()}|${r.sizeBytes ?? "?"}`;
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, { r, score: score(r.title) });
        continue;
      }
      const s = score(r.title);
      const best = s > prev.score ? r : prev.r;
      const merged: SourceResult = {
        ...best,
        seeders: maxNullable(prev.r.seeders, r.seeders),
        sizeBytes: prev.r.sizeBytes ?? r.sizeBytes,
        magnet: prev.r.magnet ?? r.magnet,
        downloadUrl: prev.r.downloadUrl ?? r.downloadUrl,
        fileIdx: prev.r.fileIdx ?? r.fileIdx ?? null,
        origins: (r.origins ?? []).reduce(addOrigin, prev.r.origins ?? []),
      };
      byKey.set(key, { r: merged, score: Math.max(s, prev.score) });
    }
  }
  return [...byKey.values()].map((v) => v.r);
}

function maxNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

/** lowercase, punctuation and separators collapsed: "Show.S01E02.1080p-GRP" → "show s01e02 1080p grp" */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export interface Collapsible {
  infoHash: string;
  result: SourceResult;
  cached: boolean | null;
}

/** keeps the first of each (title, size) group's best member; order otherwise preserved */
export function collapseSameRelease<T extends Collapsible>(items: T[]): T[] {
  if (!COLLAPSE_SAME_RELEASE) return items;
  const groups = new Map<string, T>();
  const keyOf = (c: T) =>
    c.result.sizeBytes ? `${normalizeTitle(c.result.title)}|${c.result.sizeBytes}` : null;
  for (const c of items) {
    const key = keyOf(c);
    if (!key) continue;
    const prev = groups.get(key);
    if (!prev || better(c, prev)) groups.set(key, c);
  }
  return items.filter((c) => {
    const key = keyOf(c);
    if (!key) return true;
    const keep = groups.get(key);
    if (keep !== c) {
      if (keep)
        keep.result.origins = (c.result.origins ?? []).reduce(addOrigin, keep.result.origins ?? []);
      return false;
    }
    return true;
  });
}

function better(a: Collapsible, b: Collapsible): boolean {
  const rank = (c: Collapsible) => (c.cached === true ? 2 : c.cached === null ? 1 : 0);
  if (rank(a) !== rank(b)) return rank(a) > rank(b);
  return (a.result.seeders ?? -1) > (b.result.seeders ?? -1);
}
