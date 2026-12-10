/**
 * Small text helpers shared by the engine modules (pure, no I/O).
 */

/** Video container extensions we are willing to play. */
export const VIDEO_EXTENSIONS = ["mkv", "mp4", "avi", "m2ts", "ts", "webm", "mov", "wmv"] as const;

const VIDEO_EXT_RE = new RegExp(`\\.(?:${VIDEO_EXTENSIONS.join("|")})$`, "i");
/** Extensions stripped before parsing a name (videos plus common torrent side files). */
const STRIP_EXT_RE = /\.(?:mkv|mp4|avi|m2ts|ts|webm|mov|wmv|m4v|mpe?g|flv|iso|torrent|srt|nfo)$/i;

export function isVideoFile(name: string): boolean {
  return VIDEO_EXT_RE.test(name);
}

export function stripExtension(name: string): string {
  return name.replace(STRIP_EXT_RE, "");
}

/** Split a path ("Show/Season 01/Show - 02.mkv" or with backslashes) into segments. */
export function pathSegments(path: string): string[] {
  return path.split(/[\\/]+/).filter((s) => s.trim() !== "");
}

export function basename(path: string): string {
  const parts = pathSegments(path);
  return parts[parts.length - 1] ?? path;
}

/**
 * Release-name word boundaries: a token must not touch another letter/digit.
 * (`\b` treats `_` as a word char and is useless for names like `x264-GRP`.)
 */
export function bounded(source: string, flags = "i"): RegExp {
  return new RegExp(`(?<![A-Za-z0-9])(?:${source})(?![A-Za-z0-9])`, flags);
}

/** Like `bounded`, but digits may follow (audio tags glue to channels: `DDP5.1`, `AAC2.0`). */
export function boundedAudio(source: string, flags = "i"): RegExp {
  return new RegExp(`(?<![A-Za-z0-9])(?:${source})(?![A-Za-z])`, flags);
}

const ARTICLES = new Set(["the", "a", "an"]);

/**
 * Comparison key for titles: lowercase, no diacritics, "&" -> "and", punctuation dropped,
 * acronyms joined ("S.H.I.E.L.D." -> "shield"), articles removed, then all spaces removed
 * so "Spider-Man" == "Spiderman" and "9-1-1" == "911".
 */
export function titleKey(title: string): string {
  const cleaned = title
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`´]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (cleaned === "") return "";
  const words = cleaned.split(" ");
  // join runs of single letters (acronyms written with separators) before dropping articles
  const merged: string[] = [];
  let run = "";
  let runLen = 0;
  const flush = () => {
    if (runLen > 0) merged.push(run);
    run = "";
    runLen = 0;
  };
  for (const w of words) {
    if (w.length === 1 && /\p{L}/u.test(w)) {
      run += w;
      runLen += 1;
    } else {
      flush();
      merged.push(w);
    }
  }
  flush();
  return merged.filter((w) => !ARTICLES.has(w)).join("");
}

/** Edit distance (insert/delete/substitute, each cost 1), two-row dynamic programming. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let cur = Array.from({ length: b.length + 1 }, () => 0);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length] ?? 0;
}

/** 1 for identical strings, 0 for nothing in common: 1 - distance / longer length. */
export function similarity(a: string, b: string): number {
  const longest = Math.max(a.length, b.length);
  return longest === 0 ? 1 : 1 - editDistance(a, b) / longest;
}

/** Sorted unique list of non-negative integers. */
export function uniqueSorted(values: number[]): number[] {
  return [...new Set(values.filter((n) => Number.isInteger(n) && n >= 0))].sort((a, b) => a - b);
}

/** Inclusive integer range; falls back to the two ends when the range looks bogus. */
export function intRange(from: number, to: number, maxSpan = 300): number[] {
  if (to < from || to - from > maxSpan) return [from, to].filter((n) => n >= from);
  const out: number[] = [];
  for (let n = from; n <= to; n++) out.push(n);
  return out;
}
