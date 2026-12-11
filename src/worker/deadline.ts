/**
 * The stream route's overall deadline. Nuvio gives each addon 5 s before it shows the list
 * without it (the same bound as browse/dispatch.ts META_TIMEOUT_MS), and Stremio shows
 * nothing from an addon until it answers, so a stream list must leave the Worker within
 * STREAM_DEADLINE_MS of the request arriving: 1 s is left for the network and the app.
 *
 * Inside it a cold search (search-run.ts) works backwards from the deadline:
 *
 *   request ──► meta ──► sources ──► cut ──► hashes ──► cache check ──► rank ──► pool by
 *     │                                      HASH_SHARE  └ estimate ┘  RANK_MARGIN
 *     └──► learned + library lookups (by the request's id alone, started at once)
 *   pool by ──► failed hashes, pin, formatting, JSON ──► deadline
 *               └────────────── SERVE_MARGIN_MS ──────┘
 *
 * The cache check's time is not fixed: it is learned from recent checks (check-estimate.ts),
 * so the sources get every millisecond the check leaves them. What is known to play at once
 * (the account's own library, releases the learned database or a source saw cached) needs no
 * check: when it already fills the addon's caps the answer goes out without waiting for the
 * sources. The hashes known when the first results come in go to the check at once (one
 * request), so their answers are in even when the check at the cut is late; every answer in
 * by the deadline is used, the rest stay unknown.
 *
 * Sources that have not answered by the cut keep going after the response (waitUntil); the
 * full search then ranks everything and stores the pool, so the next request is complete. A
 * cut-short answer is marked partial and cached by the app only PARTIAL_CLIENT_MAX_AGE_S.
 */
import { CHECK_ESTIMATE_DEFAULT_MS } from "./check-estimate.ts";

/** a stream list leaves the Worker this long after the request arrived (Nuvio: 5 s per addon) */
export const STREAM_DEADLINE_MS = 4_000;
/** the pool is ready this long before the deadline: failed hashes, pin, formatting, response */
export const SERVE_MARGIN_MS = 400;
/** hash resolution's time between the cut and the latest start of the cache check */
export const HASH_SHARE_MS = 300;
/** slack between the latest start of the cache check and its estimated time */
export const CHECK_START_MARGIN_MS = 100;
/** ranking and file selection after the last cache-check answer (CPU only) */
export const RANK_MARGIN_MS = 150;
/**
 * The second cache-check round runs only when this many times the first round's time is
 * left (its batch is no bigger than the first's).
 */
export const SECOND_ROUND_FACTOR = 1.5;
/** how long a player may keep a cut-short list before asking again (the search finishes meanwhile) */
export const PARTIAL_CLIENT_MAX_AGE_S = 10;

/**
 * The latest start of a cache check that must answer by `answerBy`, given its estimated time
 * (check-estimate.ts; default CHECK_ESTIMATE_DEFAULT_MS).
 */
export function checkStartBy(answerBy: number, checkMs = CHECK_ESTIMATE_DEFAULT_MS): number {
  return answerBy - checkMs - CHECK_START_MARGIN_MS;
}

/** ms left until `at` on the `now` clock (never negative) */
export function msLeft(at: number, now: () => number): number {
  return Math.max(0, at - now());
}

/**
 * `work`'s value when it settles before `at`, else `late` (the work goes on; nothing cancels
 * it). A rejection before `at` is passed on.
 */
export async function until<T, L>(
  work: Promise<T>,
  at: number,
  now: () => number,
  late: L,
): Promise<T | L> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<L>((resolve) => {
    timer = setTimeout(() => resolve(late), msLeft(at, now));
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
