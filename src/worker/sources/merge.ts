/**
 * Dedupe across sources.
 *
 * 1. mergeSourceResults: one result per info hash (lowercase hex, also taken from the magnet's
 *    btih, hex or base32). Fields are merged: the highest seeders, a known size over an
 *    unknown one (an exact size over a rounded one), the most informative title (the parse
 *    that recognises the most fields), and the union of the sources that returned it
 *    (`origins`). Results whose hash is still unknown are keyed by title + size until hash
 *    resolution; mergeDuplicates runs again once their hashes are known.
 * 2. collapseSameRelease (same-release.ts): different hashes that are the same file or the
 *    same release become one candidate.
 */
import type { SourceResult } from "../core/types.ts";
import { infoHashFromMagnet, normalizeInfoHash } from "./infohash.ts";

export { COLLAPSE_SAME_RELEASE, collapseSameRelease, type Collapsible } from "./same-release.ts";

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
  return mergeDuplicates(
    batches.flatMap(({ source, results }) =>
      results.map((raw) => ({ ...raw, origins: (raw.origins ?? []).reduce(addOrigin, [source]) })),
    ),
    score,
  );
}

/** one result per info hash (else per exact title + size), fields merged as described above */
export function mergeDuplicates(results: SourceResult[], score: TitleScore): SourceResult[] {
  const byKey = new Map<string, { r: SourceResult; score: number }>();
  for (const raw of results) {
    const hash = resultHash(raw);
    const r: SourceResult = { ...raw, infoHash: hash };
    const key = hash ? `h:${hash}` : `t:${r.title.toLowerCase()}|${r.sizeBytes ?? "?"}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { r, score: score(r.title) });
      continue;
    }
    const s = score(r.title);
    const best = s > prev.score ? r : prev.r;
    const { sizeTolerance: _, ...rest } = best;
    const merged: SourceResult = {
      ...rest,
      ...sizeOf(prev.r, r),
      seeders: maxNullable(prev.r.seeders, r.seeders),
      magnet: prev.r.magnet ?? r.magnet,
      downloadUrl: prev.r.downloadUrl ?? r.downloadUrl,
      fileIdx: prev.r.fileIdx ?? r.fileIdx ?? null,
    };
    if (prev.r.origins || r.origins) {
      merged.origins = (r.origins ?? []).reduce(addOrigin, prev.r.origins ?? []);
    }
    byKey.set(key, { r: merged, score: Math.max(s, prev.score) });
  }
  return [...byKey.values()].map((v) => v.r);
}

/** a known size over an unknown one, the more precise over the rounded one, else the first */
function sizeOf(
  a: SourceResult,
  b: SourceResult,
): Pick<SourceResult, "sizeBytes" | "sizeTolerance"> {
  const pick = !a.sizeBytes
    ? b
    : !b.sizeBytes
      ? a
      : (b.sizeTolerance ?? 0) < (a.sizeTolerance ?? 0)
        ? b
        : a;
  return pick.sizeTolerance
    ? { sizeBytes: pick.sizeBytes, sizeTolerance: pick.sizeTolerance }
    : { sizeBytes: pick.sizeBytes };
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
