/**
 * applyFilters: dedupe -> request match -> every FilterProfile rule -> rank -> limits.
 */
import type { Candidate, MediaMeta, MediaRequest, ParsedRelease } from "../core/types.ts";
import type { FilterProfile, HdrMode, VisualTag } from "@shared/filters.ts";
import { matchesRequest } from "./match.ts";
import { BYTES_PER_GB, playableSize, rankCandidates } from "./rank.ts";

/** Re-check title/season coverage here so the server can't show a wrong release by accident. */
export const ENFORCE_MATCH_IN_FILTERS = true;
/**
 * no-dv-only keeps DV releases that also carry an HDR fallback tag. Generic "HDR" counts as a
 * fallback (groups label hybrids "DV HDR"); set false to require an explicit HDR10/HDR10+ tag.
 */
export const GENERIC_HDR_IS_DV_FALLBACK = true;
/** minSeeders is skipped for releases the debrid service already has (seeds don't matter then). */
export const SEEDERS_IGNORED_WHEN_CACHED = true;

const HDR_LIKE: VisualTag[] = ["dv", "hdr", "hdr10", "hdr10plus", "hlg"];

function hdrAllowed(p: ParsedRelease, mode: HdrMode): boolean {
  const v = new Set(p.visual);
  switch (mode) {
    case "any":
      return true;
    case "no-dv":
      return !v.has("dv");
    case "no-dv-only": {
      if (!v.has("dv")) return true;
      return v.has("hdr10") || v.has("hdr10plus") || (GENERIC_HDR_IS_DV_FALLBACK && v.has("hdr"));
    }
    case "sdr-only":
      return !HDR_LIKE.some((t) => v.has(t));
  }
}

function withinBounds(sizeBytes: number, bounds: { min: number | null; max: number | null }) {
  const gb = sizeBytes / BYTES_PER_GB;
  if (bounds.min !== null && gb < bounds.min) return false;
  if (bounds.max !== null && gb > bounds.max) return false;
  return true;
}

function haystack(c: Candidate): string {
  return `${c.result.title} ${c.file?.name ?? ""}`.toLowerCase();
}

function passes(c: Candidate, profile: FilterProfile, req: MediaRequest, meta: MediaMeta): boolean {
  const p = c.parsed;
  const isMovie = req.type === "movie";
  if (p.isExtra) return false;
  if (ENFORCE_MATCH_IN_FILTERS && !matchesRequest(p, meta, req)) return false;
  if (!profile.resolutions.includes(p.resolution)) return false;
  if (profile.excludeSources.includes(p.source)) return false;
  if (profile.excludeCodecs.includes(p.codec)) return false;
  if (p.visual.some((t) => profile.excludeVisual.includes(t))) return false;
  if (p.audio.some((t) => profile.excludeAudio.includes(t))) return false;
  if (!hdrAllowed(p, profile.hdrMode)) return false;
  if (profile.cachedOnly && c.cached === false) return false;
  if (!isMovie && profile.seasonPacks === "exclude" && p.isPack) return false;

  const size = playableSize(c, meta, isMovie, false);
  if (size !== null && !withinBounds(size, isMovie ? profile.movieSizeGb : profile.episodeSizeGb)) {
    return false;
  }

  const seeders = c.result.seeders;
  const seedsMatter = !(SEEDERS_IGNORED_WHEN_CACHED && c.cached === true);
  if (seedsMatter && seeders !== null && seeders < profile.minSeeders) return false;

  const text = haystack(c);
  if (profile.excludeKeywords.some((k) => text.includes(k.toLowerCase()))) return false;
  if (
    profile.requireKeywords.length > 0 &&
    !profile.requireKeywords.some((k) => text.includes(k.toLowerCase()))
  ) {
    return false;
  }
  return true;
}

/** One candidate per info hash (case-insensitive); the best-seeded copy wins. */
function dedupe(candidates: Candidate[]): Candidate[] {
  const byHash = new Map<string, Candidate>();
  for (const c of candidates) {
    const key = c.infoHash.toLowerCase();
    const prev = byHash.get(key);
    if (!prev || (c.result.seeders ?? -1) > (prev.result.seeders ?? -1)) byHash.set(key, c);
  }
  return [...byHash.values()];
}

export function applyFilters(
  candidates: Candidate[],
  profile: FilterProfile,
  req: MediaRequest,
  meta: MediaMeta,
): Candidate[] {
  const kept = dedupe(candidates).filter((c) => passes(c, profile, req, meta));
  const ranked = rankCandidates(kept, profile, meta, req.type === "movie");
  const perRes = new Map<string, number>();
  const out: Candidate[] = [];
  for (const c of ranked) {
    if (out.length >= profile.maxResults) break;
    const n = perRes.get(c.parsed.resolution) ?? 0;
    if (profile.maxPerResolution > 0 && n >= profile.maxPerResolution) continue;
    perRes.set(c.parsed.resolution, n + 1);
    out.push(c);
  }
  return out;
}
