/**
 * Adult content in stream lists (filter profile showAdult; hidden unless switched on):
 * a title TMDB flags as adult, or a release named like adult content: an "XXX" tag (not
 * leading the name and not part of the title itself, so the "xXx" films stay) or the name
 * of a well-known adult studio / site. Common words that are also titles ("Vixen",
 * "Hustler", "Penthouse", "Private") are deliberately not markers.
 */
import type { MediaMeta } from "../core/types.ts";

/** studio / site names that only appear in adult releases (compared without separators) */
export const ADULT_STUDIOS: readonly string[] = [
  "brazzers",
  "bangbros",
  "realitykings",
  "naughtyamerica",
  "blacked",
  "blackedraw",
  "tushy",
  "tushyraw",
  "teamskeet",
  "mofos",
  "digitalplayground",
  "evilangel",
  "metart",
  "xart",
  "hegre",
  "twistys",
  "onlyfans",
  "fakehub",
  "nubiles",
  "sexart",
  "julesjordan",
  "pervcity",
  "pornhub",
];

/** words that mark adult content on their own */
const ADULT_WORDS = new Set(["porn", "xxx"]);

const tokens = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** every run of 1-3 adjacent tokens, joined ("x art" → "xart", "reality kings" → "realitykings") */
function joinedRuns(t: string[]): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < t.length; i++) {
    let run = "";
    for (let j = i; j < Math.min(t.length, i + 3); j++) {
      run += t[j];
      out.add(run);
    }
  }
  return out;
}

const STUDIOS = new Set(ADULT_STUDIOS);

/** whether a release name looks like adult content (titleWords: the requested title's words) */
export function isAdultRelease(name: string, titleWords: ReadonlySet<string> = new Set()): boolean {
  const t = tokens(name);
  for (let i = 0; i < t.length; i++) {
    const w = t[i] as string;
    if (!ADULT_WORDS.has(w) || titleWords.has(w)) continue;
    // "xXx.2002..." / "XXX.Return.of.Xander.Cage": a leading XXX is the film's title
    if (w === "xxx" && i === 0) continue;
    return true;
  }
  for (const run of joinedRuns(t)) if (STUDIOS.has(run) && !titleWords.has(run)) return true;
  return false;
}

/** the requested title's words and joined word runs (a title never hides itself) */
export function titleWordsOf(meta: Pick<MediaMeta, "title" | "aliases">): Set<string> {
  return new Set([meta.title, ...meta.aliases].flatMap((s) => [...joinedRuns(tokens(s))]));
}

/** the title is adult (TMDB), or the release is named like adult content */
export function isAdult(
  name: string,
  meta: Pick<MediaMeta, "title" | "aliases" | "adult">,
): boolean {
  return meta.adult === true || isAdultRelease(name, titleWordsOf(meta));
}
