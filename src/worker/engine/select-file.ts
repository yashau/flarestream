/**
 * Pick the playable file inside a torrent: the requested episode (from a pack, with season
 * folders / episode-only names) or the main movie file. Returns null rather than guessing.
 */
import type { DebridFile, ParsedRelease, PlayTarget } from "../core/types.ts";
import { EPISODE_ONLY_ASSUMED_SEASON } from "./episodes.ts";
import { parseRelease } from "./title.ts";
import { isVideoFile, pathSegments, stripExtension } from "./text.ts";

/** Folder names whose contents are never the feature / episode. */
const EXTRA_DIR =
  /^(?:samples?|extras?|featurettes?|trailers?|bonus(?: features)?|behind the scenes|deleted scenes|interviews?|making of|bloopers|shorts|other)$/i;
const SAMPLE_WORD = /(?<![A-Za-z0-9])sample(?![A-Za-z0-9])/i;
/**
 * Anime pack extras that are never an episode: creditless openings/endings (NCOP, NCED, also
 * numbered "NCED05"), menus, previews, promotional videos (PV) and commercials (CM). Checked on
 * file and folder names only; a torrent named "… + NCOP" is still a pack.
 */
const ANIME_EXTRA =
  /(?<![A-Za-z0-9])(?:nc ?op|nc ?ed|nc|creditless|menus?|previews?|pv|cm|scans|fonts)(?:[ ._-]?\d{1,3})?(?![A-Za-z0-9])/i;
/**
 * Specials (OVA, OAD, "SP05", "Special 05", a "Specials" folder): Stremio asks for them as
 * season 0, so they only ever answer a season-0 request. The number after the marker, else
 * the file's episode number, is the special's number.
 */
const SPECIAL = /(?<![A-Za-z0-9])(?:ova|oad|sp|specials?)(?:[ ._-]?(\d{1,3}))?(?![A-Za-z0-9])/i;
/** folders whose whole name says extras / specials (a torrent folder "Show + NCOP" is not one) */
const ANIME_EXTRA_DIR =
  /^(?:nc|nc ?op|nc ?ed|nc ?op ?(?:&|and|\+) ?nc ?ed|creditless|menus?|previews?|pvs?|cms?|scans|fonts)$/i;
const SPECIAL_DIR = /^(?:ovas?|oads?|sps?|specials?)$/i;
/** the season Stremio uses for specials */
const SPECIALS_SEASON = 0;
/** "01 - Pilot.mkv", "02.mkv", "05v2.mkv": a leading bare number is the episode when the season is known. */
const LEADING_NUMBER = /^(\d{1,3})(?:v\d)?(?=$|[ ._-])/;

interface FileInfo {
  file: DebridFile;
  dirs: string[];
  base: string;
  parsed: ParsedRelease;
  /** a special (OVA / SP / Specials folder): its number, or null when it states none */
  special: { number: number | null } | null;
}

function specialOf(base: string, dirs: string[]): FileInfo["special"] {
  const m = SPECIAL.exec(stripExtension(base));
  if (m) return { number: m[1] ? Number(m[1]) : null };
  return dirs.some((dir) => SPECIAL_DIR.test(dir.trim())) ? { number: null } : null;
}

function describe(file: DebridFile): FileInfo | null {
  const segments = pathSegments(file.name);
  const base = segments.pop();
  if (!base || !isVideoFile(base)) return null;
  const parsed = parseRelease(base);
  const stem = stripExtension(base);
  if (parsed.isExtra || SAMPLE_WORD.test(stem) || ANIME_EXTRA.test(stem)) return null;
  if (segments.some((dir) => EXTRA_DIR.test(dir.trim()) || ANIME_EXTRA_DIR.test(dir.trim()))) {
    return null;
  }
  return { file, dirs: segments, base, parsed, special: specialOf(base, segments) };
}

function largest(files: FileInfo[]): DebridFile | null {
  let best: FileInfo | null = null;
  for (const f of files) if (!best || f.file.sizeBytes > best.file.sizeBytes) best = f;
  return best?.file ?? null;
}

interface SeasonContext {
  season: number | null;
  /** true when the season was assumed (episode-only torrent), not stated by a folder/name */
  assumed: boolean;
}

/** Season implied by the nearest season folder, else by the torrent name; null if ambiguous. */
function contextSeason(info: FileInfo, torrent: ParsedRelease | null): SeasonContext {
  for (let i = info.dirs.length - 1; i >= 0; i--) {
    const seasons = parseRelease(info.dirs[i] ?? "").seasons;
    if (seasons.length === 1) return { season: seasons[0] ?? null, assumed: false };
    if (seasons.length > 1) return { season: null, assumed: false };
  }
  if (torrent?.seasons.length === 1) return { season: torrent.seasons[0] ?? null, assumed: false };
  if (torrent && torrent.seasons.length === 0 && torrent.episodes.length > 0) {
    return { season: EPISODE_ONLY_ASSUMED_SEASON, assumed: true };
  }
  return { season: null, assumed: true };
}

/** `absolute`: the episode numbers may be absolute (no season stated anywhere). */
type Coverage = { seasons: number[]; episodes: number[]; absolute: boolean } | null;

/** What season/episodes a file holds; null when the file says nothing usable. */
function coverage(info: FileInfo, torrent: ParsedRelease | null): Coverage {
  const p = info.parsed;
  if (info.special) {
    const n = info.special.number;
    const episodes = n !== null ? [n] : p.episodes;
    if (episodes.length === 0) return null;
    return { seasons: [SPECIALS_SEASON], episodes, absolute: false };
  }
  if (p.seasons.length > 0 && p.episodes.length > 0) {
    return { seasons: p.seasons, episodes: p.episodes, absolute: false };
  }
  if (p.seasons.length > 0) return null;
  let episodes = p.episodes;
  if (episodes.length === 0) {
    const lead = LEADING_NUMBER.exec(stripExtension(info.base));
    if (!lead) return null;
    episodes = [Number(lead[1])];
  }
  const ctx = contextSeason(info, torrent);
  // episode-only names without a stated season can still match an absolute episode number
  return { seasons: ctx.season === null ? [] : [ctx.season], episodes, absolute: ctx.assumed };
}

function coversTarget(cov: Coverage, target: PlayTarget): boolean {
  if (!cov || target.episode === null || target.season === null) return false;
  if (cov.seasons.includes(target.season) && cov.episodes.includes(target.episode)) return true;
  const abs = target.absoluteEpisode;
  return cov.absolute && abs != null && cov.episodes.includes(abs);
}

export function selectFile(files: DebridFile[], target: PlayTarget): DebridFile | null {
  const infos = files.map(describe).filter((f): f is FileInfo => f !== null);
  if (infos.length === 0) return null;
  const hinted = target.fileId ? infos.find((f) => f.file.id === target.fileId) : undefined;

  const airDate = target.airDate ?? null;
  const wantsEpisode = target.season !== null && target.episode !== null;
  if (target.type === "movie" || (!wantsEpisode && airDate === null)) {
    return hinted?.file ?? largest(infos);
  }

  const torrent = target.title ? parseRelease(target.title) : null;
  const covs = new Map(infos.map((f) => [f, coverage(f, torrent)] as const));
  const matching = infos.filter((f) => coversTarget(covs.get(f) ?? null, target));
  // a file holding just this episode beats a multi-episode file (S01E01E02) that also has it
  const singles = matching.filter((f) => covs.get(f)?.episodes.length === 1);
  const preferred = singles.length > 0 ? singles : matching;
  if (hinted && preferred.includes(hinted)) return hinted.file;
  if (preferred.length > 0) return largest(preferred);

  // daily shows: files named by air date ("Show.2024.01.15.mkv")
  if (airDate !== null) {
    const dated = infos.filter((f) => f.parsed.airDate === airDate);
    if (dated.length > 0) return largest(dated);
  }

  // single-episode torrent whose video file names carry no episode info at all
  const isThatEpisode =
    torrent !== null &&
    ((torrent.seasons.length === 1 &&
      torrent.seasons[0] === target.season &&
      torrent.episodes.length === 1 &&
      torrent.episodes[0] === target.episode) ||
      (airDate !== null && torrent.airDate === airDate));
  if (!isThatEpisode) return null;
  const silent = infos.filter((f) => covs.get(f) === null && !isSeriesFile(f.parsed));
  return silent.length === infos.length ? largest(silent) : null;
}

function isSeriesFile(p: ParsedRelease): boolean {
  return p.seasons.length > 0 || p.episodes.length > 0 || (p.airDate ?? null) !== null;
}
