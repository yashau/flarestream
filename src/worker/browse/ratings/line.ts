/**
 * How ratings read: "IMDb 8.1 · RT 94% · MC 82 · LB 3.9". Nuvio has no ratings field, so the
 * line goes in front of the description (Stremio shows it there too).
 */
import { RATING_SOURCES, type RatingSource } from "@shared/browse.ts";
import type { Scores } from "./mdblist.ts";

export const LINE_SEPARATOR = " · ";
/** between the ratings line and the description (owner may prefer a blank line) */
export const LINE_BREAK = "\n";

const LABEL: Record<RatingSource, string> = {
  imdb: "IMDb",
  tomatoes: "RT",
  audience: "RT Audience",
  metacritic: "MC",
  letterboxd: "LB",
  tmdb: "TMDB",
  trakt: "Trakt",
  rogerebert: "Ebert",
  mal: "MAL",
};

const oneDecimal = (n: number) => n.toFixed(1);
const percent = (n: number) => `${Math.round(n)}%`;
/** 0–10 or 0–100 (MDBList reports some sources either way) */
const tenOrPercent = (n: number) => (n > 10 ? percent(n) : oneDecimal(n));

const VALUE: Record<RatingSource, (n: number) => string> = {
  imdb: oneDecimal,
  tomatoes: percent,
  audience: percent,
  metacritic: (n) => String(Math.round(n)),
  letterboxd: oneDecimal,
  tmdb: tenOrPercent,
  trakt: tenOrPercent,
  rogerebert: (n) => `${oneDecimal(n)}/4`,
  mal: oneDecimal,
};

/** One value as shown ("94%", "8.1"). */
export const ratingValue = (source: RatingSource, n: number) => VALUE[source](n);

/** Every known score as display strings, in registry order (for `app_extras.ratings`). */
export function ratingsRecord(scores: Scores): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of RATING_SOURCES) {
    const n = scores[s];
    if (n !== undefined) out[s] = ratingValue(s, n);
  }
  return out;
}

/** The line for the chosen sources, in the chosen order ("" when none has a score). */
export function ratingsLine(scores: Scores, sources: readonly RatingSource[]): string {
  return sources
    .flatMap((s) => {
      const n = scores[s];
      return n === undefined ? [] : [`${LABEL[s]} ${ratingValue(s, n)}`];
    })
    .join(LINE_SEPARATOR);
}

/** The description with the line in front (once). */
export function withLine(description: string | undefined, line: string): string {
  if (!line) return description ?? "";
  if (!description) return line;
  if (description.startsWith(line)) return description;
  return `${line}${LINE_BREAK}${description}`;
}
