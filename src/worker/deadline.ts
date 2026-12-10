/**
 * The stream route's overall deadline. Nuvio gives each addon 5 s before it shows the list
 * without it (the same bound as browse/dispatch.ts META_TIMEOUT_MS), and Stremio shows
 * nothing from an addon until it answers, so a stream list must leave the Worker within
 * STREAM_DEADLINE_MS of the request arriving: 1 s is left for the network and the app.
 *
 * Inside it a cold search (search-run.ts) works backwards from the deadline:
 *
 *   request ──► meta + sources ──► cut ──► hashes + cache check (+ second round) ──► pool by
 *                                          └──────── CHECK_RESERVE_MS ──────────┘
 *   pool by ──► failed hashes, pin, formatting, JSON ──► deadline
 *               └────────────── SERVE_MARGIN_MS ──────┘
 *
 * Sources that have not answered by the cut keep going after the response (waitUntil); the
 * full search then ranks everything and stores the pool, so the next request is complete. A
 * cut-short answer is marked partial and cached by the app only PARTIAL_CLIENT_MAX_AGE_S.
 */

/** a stream list leaves the Worker this long after the request arrived (Nuvio: 5 s per addon) */
export const STREAM_DEADLINE_MS = 4_000;
/** the pool is ready this long before the deadline: failed hashes, pin, formatting, response */
export const SERVE_MARGIN_MS = 400;
/** sources are cut this long before the pool is due: hash resolution and the cache check */
export const CHECK_RESERVE_MS = 1_500;
/** of CHECK_RESERVE_MS, what hash resolution leaves for the cache check itself */
export const HASH_RESERVE_MS = 900;
/** ranking and file selection after the last cache-check answer (CPU only) */
export const RANK_MARGIN_MS = 150;
/**
 * The second cache-check round runs only when this many times the first round's time is
 * left (its batch is no bigger than the first's).
 */
export const SECOND_ROUND_FACTOR = 1.5;
/** how long a player may keep a cut-short list before asking again (the search finishes meanwhile) */
export const PARTIAL_CLIENT_MAX_AGE_S = 10;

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
