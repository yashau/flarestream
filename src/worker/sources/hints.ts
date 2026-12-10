/**
 * Ranking hints some source kinds can give for a title (e.g. preferred release groups). They
 * are gathered in parallel with the search, cached, bounded by a short deadline, and never
 * block or fail it: a slow or failing provider simply gives no hint.
 * Providers register below, one entry per line, sorted by kind.
 */
import type { SourceKind } from "@shared/sources.ts";
import type {
  MediaMeta,
  MediaRequest,
  PreferGroups,
  RankHints,
  SourceContext,
  SourceSpec,
} from "../core/types.ts";
import { mediaKeys } from "./learned.ts";
import type { LoadedSource } from "./load.ts";
import { seadexRankHint } from "./seadex.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const HINTS_CACHE_PREFIX = "hints:";

export type RankHintProvider = (
  spec: SourceSpec,
  ctx: SourceContext,
  meta: MediaMeta,
  req: MediaRequest,
  signal: AbortSignal,
) => Promise<RankHints | null>;

export const RANK_HINT_PROVIDERS: Partial<Record<SourceKind, RankHintProvider>> = {
  seadex: seadexRankHint,
};

/** hints are per title, not per episode; cached this long (null answers too) */
export const RANK_HINT_CACHE_S = 6 * 3600;
/** a hint that takes longer than this is skipped for the request */
export const RANK_HINT_TIMEOUT_MS = 1500;

function mergeGroups(all: PreferGroups[]): PreferGroups | undefined {
  if (all.length === 0) return undefined;
  const best = [...new Set(all.flatMap((g) => g.best))];
  const taken = new Set(best.map((g) => g.toLowerCase()));
  const alternatives = [...new Set(all.flatMap((g) => g.alternatives))].filter(
    (g) => !taken.has(g.toLowerCase()),
  );
  return { best, alternatives };
}

async function oneHint(
  provider: RankHintProvider,
  source: LoadedSource,
  ctx: SourceContext,
  meta: MediaMeta,
  req: MediaRequest,
  timeoutMs: number,
): Promise<RankHints | null> {
  const titleKey = mediaKeys(req, meta)[0];
  // one IMDb/TVDB title can span several anime entries (seasons, cours): key those apart
  const part = meta.anilistId != null ? `:al${meta.anilistId}` : `:s${req.season ?? 0}`;
  const key = titleKey ? `${HINTS_CACHE_PREFIX}${source.spec.id}:${titleKey}${part}` : null;
  if (key) {
    const hit = await ctx.cache.get<{ hints: RankHints | null }>(key).catch(() => null);
    if (hit) return hit.hints;
  }
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      ctrl.abort();
      resolve(null);
    }, timeoutMs);
  });
  try {
    const hints = await Promise.race([
      provider(source.spec, ctx, meta, req, ctrl.signal).then((h) => ({ h })),
      deadline,
    ]);
    if (!hints) return null; // timed out: try again next time, don't cache
    if (key) await ctx.cache.put(key, { hints: hints.h }, RANK_HINT_CACHE_S).catch(() => {});
    return hints.h;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Hints from every loaded source whose kind has a provider; {} when there are none. */
export async function resolveRankHints(opts: {
  sources: LoadedSource[];
  ctx: SourceContext;
  meta: MediaMeta;
  req: MediaRequest;
  providers?: Partial<Record<SourceKind, RankHintProvider>>;
  timeoutMs?: number;
}): Promise<RankHints> {
  const providers = opts.providers ?? RANK_HINT_PROVIDERS;
  const jobs = opts.sources.flatMap((s) => {
    const p = providers[s.spec.kind];
    return p
      ? [oneHint(p, s, opts.ctx, opts.meta, opts.req, opts.timeoutMs ?? RANK_HINT_TIMEOUT_MS)]
      : [];
  });
  if (jobs.length === 0) return {};
  const hints = (await Promise.all(jobs)).filter((h): h is RankHints => h !== null);
  const preferGroups = mergeGroups(hints.flatMap((h) => (h.preferGroups ? [h.preferGroups] : [])));
  return preferGroups ? { preferGroups } : {};
}
