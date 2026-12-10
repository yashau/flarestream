/**
 * Maps TMDB's episodes onto IMDb's (Cinemeta's) season/episode numbers, so the "tt…:S:E" ids we
 * emit name the episode other stream addons (and ours) will look for.
 *
 * TMDB and IMDb often cut a show differently: One Piece is 23 arcs of absolute-numbered
 * episodes on TMDB and 23 per-year seasons on IMDb; Game of Thrones has 300 specials on TMDB
 * and 55 on IMDb. So, separately for regular episodes and for specials:
 * 1. a season both sides number the same (same episode numbers, air dates within two days
 *    where both have one) maps one to one;
 * 2. the rest are paired by air date (same day first, then ±1, ±2 days: time zones), keeping
 *    both sides in order;
 * 3. a run of unpaired episodes between two pairs maps in order when both sides have the same
 *    number of them.
 * What is still unpaired has no IMDb episode: regular ones keep a tmdb: id, specials are left
 * out (IMDb's specials are the ones people can find streams for).
 */

/** An episode on either side; `day` is the UTC calendar day (days since 1970-01-01). */
export interface EpisodeRef {
  season: number;
  episode: number;
  day: number | null;
}

export type SeasonEpisode = { season: number; episode: number };

/** most days an air date may differ by and still be the same broadcast */
const DAY_SLACK = 2;
const DAY_ORDER = [0, -1, 1, -2, 2];

export const episodeKey = (season: number, episode: number) => `${season}:${episode}`;

/** UTC day of "YYYY-MM-DD" or an ISO date-time, else null. */
export function dayOf(value: string | null | undefined): number | null {
  if (!value) return null;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? `${value.trim()}T00:00:00Z` : value;
  const t = Date.parse(day);
  return Number.isNaN(t) ? null : Math.floor(t / 86_400_000);
}

const byOrder = (a: EpisodeRef, b: EpisodeRef) => a.season - b.season || a.episode - b.episode;

function groupBySeason(eps: readonly EpisodeRef[]): Map<number, EpisodeRef[]> {
  const out = new Map<number, EpisodeRef[]>();
  for (const e of eps) {
    const list = out.get(e.season) ?? [];
    list.push(e);
    out.set(e.season, list);
  }
  for (const list of out.values()) list.sort(byOrder);
  return out;
}

/** Same episode numbers, and air dates agree wherever both sides have one. */
function sameSeason(a: readonly EpisodeRef[], b: readonly EpisodeRef[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((x, i) => {
    const y = b[i];
    if (!y || x.episode !== y.episode) return false;
    return x.day === null || y.day === null || Math.abs(x.day - y.day) <= DAY_SLACK;
  });
}

/** Pairs two episode lists (each in its own order) by air date, then by order between pairs. */
function align(
  tmdb: readonly EpisodeRef[],
  imdb: readonly EpisodeRef[],
  out: Map<string, SeasonEpisode>,
): void {
  const byDay = new Map<number, number[]>();
  imdb.forEach((e, j) => {
    if (e.day === null) return;
    const list = byDay.get(e.day) ?? [];
    list.push(j);
    byDay.set(e.day, list);
  });
  // the two sides usually differ by a fixed day (US evening vs UTC): try that offset first, so
  // a show with several episodes a few days apart pairs each with its own broadcast
  const hits = (delta: number) =>
    tmdb.filter((e) => e.day !== null && byDay.has(e.day + delta)).length;
  const best = DAY_ORDER.reduce((a, b) => (hits(b) > hits(a) ? b : a));
  const order = DAY_ORDER.toSorted((a, b) => Math.abs(a - best) - Math.abs(b - best));
  const match = Array.from<number>({ length: tmdb.length }).fill(-1);
  const used = new Uint8Array(imdb.length);
  let last = -1;
  tmdb.forEach((e, k) => {
    if (e.day === null) return;
    for (const delta of order) {
      const j = byDay.get(e.day + delta)?.find((c) => !used[c] && c > last);
      if (j !== undefined) {
        match[k] = j;
        used[j] = 1;
        last = j;
        return;
      }
    }
  });
  // runs between pairs (and before the first / after the last) of equal length map in order
  let prevT = -1;
  let prevI = -1;
  for (let k = 0; k <= tmdb.length; k++) {
    const j = k < tmdb.length ? (match[k] ?? -1) : imdb.length;
    if (j < 0) continue;
    const gapT = k - prevT - 1;
    const gapI = j - prevI - 1;
    if (gapT > 0 && gapT === gapI) {
      for (let n = 1; n <= gapT; n++) match[prevT + n] = prevI + n;
    }
    prevT = k;
    prevI = j;
  }
  match.forEach((j, k) => {
    const t = tmdb[k];
    const i = imdb[j];
    if (t && i) out.set(episodeKey(t.season, t.episode), { season: i.season, episode: i.episode });
  });
}

/** specials kept when IMDb's list is not there to trim them (Game of Thrones has 300 on TMDB) */
export const MAX_UNMAPPED_SPECIALS = 50;

/**
 * The stream id of each TMDB episode (null: leave the episode out):
 * - IMDb's list known: the mapped IMDb "tt…:S:E", else "tmdb:<id>:S:E"; unmapped specials out;
 * - IMDb's list unknown (Cinemeta could not be asked): "tt…:S:E" when TMDB numbers each season
 *   from 1 (then its numbers usually are IMDb's), "tmdb:" for a show TMDB numbers absolutely
 *   (never an absolute number under a tt id); the first MAX_UNMAPPED_SPECIALS specials;
 * - no IMDb id, or IMDb lists no episodes: "tmdb:" ids, the first MAX_UNMAPPED_SPECIALS specials.
 */
export function episodeIds(opts: {
  tmdbId: number;
  imdbId: string | undefined;
  tmdb: readonly EpisodeRef[];
  /** IMDb's episodes; null: unknown */
  imdb: readonly EpisodeRef[] | null;
}): (season: number, episode: number) => string | null {
  const { tmdbId, imdbId, tmdb, imdb } = opts;
  const tmdbStyle = (s: number, e: number) => `tmdb:${tmdbId}:${s}:${e}`;
  if (imdbId && imdb && imdb.length > 0) {
    const map = mapEpisodes(tmdb, imdb);
    return (s, e) => {
      const m = map.get(episodeKey(s, e));
      if (m) return `${imdbId}:${m.season}:${m.episode}`;
      return s === 0 ? null : tmdbStyle(s, e);
    };
  }
  const specials = new Set(
    tmdb
      .filter((e) => e.season === 0)
      .map((e) => e.episode)
      .toSorted((a, b) => a - b)
      .slice(0, MAX_UNMAPPED_SPECIALS),
  );
  const firstEpisode = new Map<number, number>();
  for (const e of tmdb) {
    firstEpisode.set(e.season, Math.min(firstEpisode.get(e.season) ?? e.episode, e.episode));
  }
  // a later season that does not start at 1 means TMDB numbers the show absolutely
  const absolute = [...firstEpisode].some(([s, first]) => s > 1 && first !== 1);
  const trustTt = imdbId !== undefined && imdb === null;
  return (s, e) => {
    if (s === 0 && !specials.has(e)) return null;
    if (trustTt && (s === 0 || !absolute)) return `${imdbId}:${s}:${e}`;
    return tmdbStyle(s, e);
  };
}

/**
 * TMDB "season:episode" → IMDb season and episode, for every TMDB episode that has one.
 * Season 0 maps only to season 0, other seasons only to other seasons.
 */
export function mapEpisodes(
  tmdb: readonly EpisodeRef[],
  imdb: readonly EpisodeRef[],
): Map<string, SeasonEpisode> {
  const out = new Map<string, SeasonEpisode>();
  for (const specials of [true, false]) {
    const t = groupBySeason(tmdb.filter((e) => (e.season === 0) === specials));
    const i = groupBySeason(imdb.filter((e) => (e.season === 0) === specials));
    const restT: EpisodeRef[] = [];
    const restI: EpisodeRef[] = [];
    for (const [season, list] of t) {
      const theirs = i.get(season);
      if (theirs && sameSeason(list, theirs)) {
        for (const e of list)
          out.set(episodeKey(season, e.episode), { season, episode: e.episode });
        i.delete(season);
      } else {
        restT.push(...list);
      }
    }
    for (const list of i.values()) restI.push(...list);
    align(restT.sort(byOrder), restI.sort(byOrder), out);
  }
  return out;
}
