/**
 * Second dedupe pass (COLLAPSE_SAME_RELEASE), across DIFFERENT info hashes, once the debrid
 * check has run. Two kinds of "the same thing" become one stream:
 *
 * 1. Same file: the debrid check picked a file of identical name and exact byte size in
 *    both torrents (a re-upload, or a single-episode torrent that is a verbatim copy of a
 *    pack's file). Only the chosen file counts: a season pack and a single episode merge
 *    only when that file is byte-identical, never because they cover the same episode.
 * 2. Same release: the PARSED release agrees (title, year, season/episode coverage, pack,
 *    resolution, source, codec, visual tags, edition, release group) and the sizes agree,
 *    exactly, or within the rounding margin of a size read from display text
 *    (SourceResult.sizeTolerance). Site decorations ("[eztv]", "www.site.org -", ".mkv",
 *    "(1080p)") don't change the parse, so they don't keep duplicates apart.
 *
 * Never merged: different episodes or seasons, a pack and a single, different groups,
 * resolutions, sources, codecs, visual tags or editions (PROPER, REPACK, Extended, ...).
 * A field one side doesn't name (resolution/source/codec "unknown") is no conflict; a
 * missing group is none only when both sizes are exact and equal.
 *
 * Of each group the torrent already in the account is kept, else the cached one, else the most
 * seeded; it gets the union of the
 * origins and the most seeders, and (same release only) the most informative title.
 */
import type { DebridFile, ParsedRelease, SourceResult } from "../core/types.ts";
import { basename, bounded, titleKey } from "../engine/text.ts";

/** second dedupe pass across different hashes of the same release / file */
export const COLLAPSE_SAME_RELEASE = true;

export interface Collapsible {
  infoHash: string;
  result: SourceResult;
  parsed: ParsedRelease;
  cached: boolean | null;
  inLibrary?: boolean;
  file?: DebridFile;
}

/** how many recognised fields a release name carries (picks the best title of duplicates) */
export function titleScore(p: ParsedRelease): number {
  return (
    (p.resolution !== "unknown" ? 1 : 0) +
    (p.source !== "unknown" ? 1 : 0) +
    (p.codec !== "unknown" ? 1 : 0) +
    (p.group ? 1 : 0) +
    p.visual.length +
    p.audio.length +
    (p.year !== null ? 1 : 0)
  );
}

const EDITIONS: [string, RegExp][] = [
  ["proper", bounded("proper")],
  ["repack", bounded("repack\\d?")],
  ["rerip", bounded("rerip")],
  ["real", bounded("REAL", "")],
  ["extended", bounded("extended")],
  ["directors", bounded("directors? ?cut")],
  ["theatrical", bounded("theatrical")],
  ["unrated", bounded("unrated")],
  ["uncut", bounded("uncut")],
  ["uncensored", bounded("uncensored")],
  ["remastered", bounded("remastered")],
  ["imax", bounded("imax")],
  ["criterion", bounded("criterion")],
  ["special", bounded("special edition")],
  ["final", bounded("final cut")],
  ["open matte", bounded("open ?matte")],
  ["hybrid", bounded("hybrid")],
];

/** edition / re-release markers of a name ("proper", "extended", ...), sorted */
export function editions(title: string): string[] {
  const text = title.replace(/[._]/g, " ");
  return EDITIONS.filter(([, re]) => re.test(text)).map(([name]) => name);
}

/** "exact": both exact and equal; "approx": within the rounding margins; null: differ/unknown */
export function sizesAgree(a: SourceResult, b: SourceResult): "exact" | "approx" | null {
  if (!a.sizeBytes || !b.sizeBytes) return null;
  const margin = (a.sizeTolerance ?? 0) + (b.sizeTolerance ?? 0);
  if (margin === 0) return a.sizeBytes === b.sizeBytes ? "exact" : null;
  return Math.abs(a.sizeBytes - b.sizeBytes) <= margin ? "approx" : null;
}

/** same members, any order */
const sameList = (a: readonly (string | number)[], b: readonly (string | number)[]) => {
  const key = (l: readonly (string | number)[]) =>
    l
      .map(String)
      .sort((x, y) => (x < y ? -1 : x > y ? 1 : 0))
      .join("|");
  return a.length === b.length && key(a) === key(b);
};

/** equal, or one side doesn't say */
const fits = (a: string, b: string) => a === b || a === "unknown" || b === "unknown";

interface Side {
  result: SourceResult;
  parsed: ParsedRelease;
}

export function sameRelease(a: Side, b: Side): boolean {
  const size = sizesAgree(a.result, b.result);
  if (!size) return false;
  const pa = a.parsed;
  const pb = b.parsed;
  const key = titleKey(pa.title);
  if (key === "" || key !== titleKey(pb.title)) return false;
  if (pa.year !== null && pb.year !== null && pa.year !== pb.year) return false;
  if (!sameList(pa.seasons, pb.seasons) || !sameList(pa.episodes, pb.episodes)) return false;
  if (pa.isPack !== pb.isPack || pa.isComplete !== pb.isComplete) return false;
  if ((pa.airDate ?? null) !== (pb.airDate ?? null) || pa.isExtra !== pb.isExtra) return false;
  if (!fits(pa.resolution, pb.resolution) || !fits(pa.source, pb.source)) return false;
  if (!fits(pa.codec, pb.codec) || !sameList(pa.visual, pb.visual)) return false;
  if (!sameList(editions(a.result.title), editions(b.result.title))) return false;
  const ga = pa.group?.toLowerCase() ?? null;
  const gb = pb.group?.toLowerCase() ?? null;
  if (ga === gb) return true;
  return size === "exact" && (ga === null || gb === null);
}

/** "show.s01e02.mkv|1234": the chosen file, when the debrid check named one */
function fileKey(c: Collapsible): string | null {
  const f = c.file;
  if (!f || !(f.sizeBytes > 0)) return null;
  const name = basename(f.name).trim().toLowerCase();
  return name ? `${name}|${f.sizeBytes}` : null;
}

/**
 * Which twin of one release is kept: in the account's library (plays without adding a torrent),
 * then cached, unknown, not cached. Picks among copies of the same release only; ranking
 * against other releases follows the addon's sort (engine/rank.ts).
 */
const rank = (c: Collapsible) =>
  c.inLibrary ? 3 : c.cached === true ? 2 : c.cached === null ? 1 : 0;

function better(a: Collapsible, b: Collapsible): boolean {
  if (rank(a) !== rank(b)) return rank(a) > rank(b);
  return (a.result.seeders ?? -1) > (b.result.seeders ?? -1);
}

const addOrigin = (list: string[], name: string) => (list.includes(name) ? list : [...list, name]);

function maxSeeders(group: Collapsible[]): number | null {
  const known = group.map((c) => c.result.seeders).filter((n): n is number => n !== null);
  return known.length ? Math.max(...known) : null;
}

/** the kept member of a group, carrying what the others knew */
function mergeGroup<T extends Collapsible>(group: T[], adoptTitle: boolean): T {
  const keep = group.reduce((best, c) => (better(c, best) ? c : best));
  if (group.length === 1) return keep;
  const origins = group.reduce<string[]>(
    (acc, c) => (c.result.origins ?? []).reduce(addOrigin, acc),
    keep.result.origins ?? [],
  );
  const titled = adoptTitle
    ? group.reduce((best, c) => (titleScore(c.parsed) > titleScore(best.parsed) ? c : best), keep)
    : keep;
  return {
    ...keep,
    parsed: titled.parsed,
    result: {
      ...keep.result,
      title: titled.result.title,
      seeders: maxSeeders(group),
      origins,
    },
  };
}

/**
 * Clusters items with `same`: an item joins the first group whose every member is the same
 * as it (so a chain a~b~c never joins a and c on its own); groups in first-member order.
 */
function cluster<T>(items: T[], same: (a: T, b: T) => boolean): T[][] {
  const groups: T[][] = [];
  for (const c of items) {
    const group = groups.find((g) => g.every((m) => same(m, c)));
    if (group) group.push(c);
    else groups.push([c]);
  }
  return groups;
}

/**
 * One group per same file, then per same release (see the module comment). Each group is
 * [kept, ...twins]: the kept item carries what the whole group knew; the twins are the other
 * torrents unchanged, best first (cached, then most seeded), as hidden backups for the kept.
 */
export function collapseGroups<T extends Collapsible>(items: T[]): T[][] {
  if (!COLLAPSE_SAME_RELEASE) return items.map((c) => [c]);
  const byFile = cluster(items, (a, b) => {
    const k = fileKey(a);
    return k !== null && k === fileKey(b);
  }).map((members) => ({ rep: mergeGroup(members, false), members }));
  return cluster(byFile, (a, b) => sameRelease(a.rep, b.rep)).map((g) => {
    const kept = mergeGroup(
      g.map((x) => x.rep),
      true,
    );
    const twins = g
      .flatMap((x) => x.members)
      .filter((m) => m.infoHash !== kept.infoHash)
      .sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));
    return [kept, ...twins];
  });
}

/** the kept item of each group (collapseGroups) */
export function collapseSameRelease<T extends Collapsible>(items: T[]): T[] {
  return collapseGroups(items).flatMap((g) => g.slice(0, 1));
}
