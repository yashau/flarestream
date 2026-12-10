/**
 * Admin diagnostic for an anime meta (behind Cloudflare Access with the rest of /api):
 *   GET /api/addons/:id/anime-meta?id=kitsu:12&type=series
 * Runs the anime meta build for the id with the addon's browse settings, as the public meta
 * route would but without its built-meta cache and time limit, and answers every step: the ids
 * from the anime id index (read, build, by which id), the aired-count decision and why, which
 * parts came in time, timings, and the result. Also what the caches hold: the index's built
 * marker, Kitsu's mappings of a kitsu: id, and the meta the public route has stored. Nothing is
 * written beyond what a build writes anyway. No key is in the answer.
 */
import { resolveBrowse } from "@shared/browse.ts";
import { ANIME_IDS_PREFIX } from "../anime/ids.ts";
import { diagnoseAnimeMeta, META_ID_RE } from "../browse/anime/meta.ts";
import { metaKvKey, type CachedMeta } from "../browse/cache.ts";
import type { BrowseCtx, MetaDetail, MetaQuery } from "../browse/types.ts";
import { browseKeys, deployVersion, errorMessage, redact } from "../lib/env.ts";
import { SOURCE_CACHE_PREFIX } from "../sources/pool.ts";
import { apiError, defer, originOf, type C, type ServerCtx } from "./context.ts";
import { addonUrls } from "./urls.ts";

const summary = (meta: MetaDetail | undefined) =>
  meta
    ? {
        name: meta.name,
        status: meta.status ?? null,
        videos: meta.videos?.length ?? 0,
        lastVideo: meta.videos?.at(-1) ?? null,
      }
    : null;

async function readJson(kv: KVNamespace, key: string): Promise<unknown> {
  try {
    return await kv.get(key, "json");
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function animeMetaDiagnostic(c: C, sc: ServerCtx): Promise<Response> {
  const addon = await sc.repo(c.env).getAddon(c.req.param("id") ?? "");
  if (!addon) return apiError(c, 404, "addon not found");
  const id = c.req.query("id")?.trim() ?? "";
  const match = META_ID_RE.exec(id);
  if (!match) return apiError(c, 400, "id must be kitsu:<n>, mal:<n> or anilist:<n>");
  const q: MetaQuery = { type: c.req.query("type") === "movie" ? "movie" : "series", id };
  const version = deployVersion(c.env);
  const ctx: BrowseCtx = {
    keys: browseKeys(c.env),
    settings: resolveBrowse(addon.filters.browse),
    kv: c.env.CACHE,
    edge: sc.edgeCache(c.env),
    origin: originOf(c),
    manifestUrl: addonUrls(originOf(c), addon.token).manifestUrl,
    fetch: (input, init) => fetch(input, init),
    signal: c.req.raw.signal,
    now: sc.now(),
    background: (work) => defer(c, work),
    deployVersion: version,
  };
  const indexKey = (k: string) => `${SOURCE_CACHE_PREFIX}${ANIME_IDS_PREFIX}${k}`;
  const storedKey = metaKvKey(q, ctx.settings.language, version);
  const [built, kitsuMapping, stored] = await Promise.all([
    readJson(ctx.kv, indexKey("built")),
    match[1] === "kitsu" ? readJson(ctx.kv, indexKey(`kitsu:${match[2]}`)) : null,
    readJson(ctx.kv, storedKey),
  ]);
  const started = Date.now();
  try {
    const run = await diagnoseAnimeMeta(q, ctx);
    return c.json({
      id,
      type: q.type,
      deployVersion: version,
      keys: { tmdb: Boolean(ctx.keys.tmdb), mal: Boolean(ctx.keys.mal) },
      before: {
        indexBuilt: built,
        kitsuMapping,
        storedMeta: summary((stored as CachedMeta | null)?.meta),
        storedMetaTtlSeconds: (stored as CachedMeta | null)?.ttlSeconds ?? null,
      },
      tookMs: Date.now() - started,
      steps: run.steps,
      result: run.result
        ? {
            ...summary(run.result.meta),
            ttlSeconds: run.result.ttlSeconds,
            partial: run.partial,
          }
        : null,
    });
  } catch (err) {
    return apiError(c, 500, redact(errorMessage(err), c.env));
  }
}
