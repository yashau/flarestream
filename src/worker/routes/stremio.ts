/**
 * Public Stremio/Nuvio addon routes under /u/:token (Access bypass; the token is the secret).
 */
import { Hono } from "hono";
import type { MediaRequest } from "../core/types.ts";
import type { AddonRecord, Repo } from "../db/repo.ts";
import { metaConfig, type HonoEnv } from "../lib/env.ts";
import { renderInstallPage } from "../pages/install.ts";
import { FRESHNESS } from "../freshness.ts";
import { pinSince } from "../pack-pin.ts";
import { searchStreams } from "../pipeline.ts";
import { apiError, defer, originOf, type C, type ServerCtx } from "./context.ts";
import { openAccount } from "./debrid-account.ts";
import { MANIFEST_DEDUPE_S, recordEvent, recordEventOnce, touchLastSeen } from "./events.ts";
import { browseCatalog, browseMeta } from "../browse/dispatch.ts";
import { buildManifest } from "../browse/manifest.ts";
import { fslibStreams } from "./library.ts";
import { playHandler } from "./play.ts";
import { usenetPlayHandler } from "./usenet-play.ts";
import { usenetInsertAt, usenetStreams } from "../usenet-streams.ts";
import { noticeStream, searchNotice, type StreamNotice } from "./status.ts";
import { addonUrls } from "./urls.ts";

export { ADDON_VERSION } from "../browse/manifest.ts";
/**
 * Client caching of a non-empty stream list: max-age by the title's freshness
 * (freshness.ts clientMaxAgeS, part of its visibility bound), no stale-while-revalidate (an
 * app showing a stale copy would add its window to the bound); stale-if-error keeps a list
 * when the addon is unreachable.
 */
export const STREAM_STALE_ERROR_S = 86_400;
/** an empty (or status-row) list, so a retry soon after picks up new results */
export const EMPTY_STREAM_CACHE_MAX_AGE_S = 60;

const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

export function corsHeaders(headers: Headers): void {
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "*");
}

function notFound(c: C) {
  return apiError(c, 404, "not found");
}

export function stremioRoutes(sc: ServerCtx) {
  const r = new Hono<HonoEnv>();

  r.use("*", async (c, next) => {
    if (c.req.method === "OPTIONS") {
      const res = new Response(null, { status: 204 });
      corsHeaders(res.headers);
      return res;
    }
    await next();
    corsHeaders(c.res.headers);
  });

  /** Enabled addon for the :token param, or null (unknown and disabled look the same). */
  async function load(c: C): Promise<{ addon: AddonRecord; repo: Repo } | null> {
    const token = c.req.param("token") ?? "";
    if (!TOKEN_RE.test(token)) return null;
    const repo = sc.repo(c.env);
    const addon = await repo.getAddonByToken(token);
    if (!addon || !addon.enabled) return null;
    touchLastSeen(c, sc, repo, addon);
    return { addon, repo };
  }

  /** The switched-off addon for the :token param, or null. */
  async function disabledAddon(c: C): Promise<AddonRecord | null> {
    const token = c.req.param("token") ?? "";
    if (!TOKEN_RE.test(token)) return null;
    const addon = await sc.repo(c.env).getAddonByToken(token);
    return addon && !addon.enabled ? addon : null;
  }

  const page = async (c: C) => {
    const found = await load(c);
    if (!found) return notFound(c);
    const origin = originOf(c);
    const urls = addonUrls(origin, found.addon.token);
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    return c.html(
      renderInstallPage({
        addonName: found.addon.name,
        recipient: found.addon.recipient,
        manifestUrl: urls.manifestUrl,
        stremioUrl: urls.stremioUrl,
        logoUrl: `${origin}/favicon.svg`,
      }),
    );
  };
  r.get("/:token", page);
  r.get("/:token/", page);

  r.get("/:token/manifest.json", async (c) => {
    const found = await load(c);
    if (!found) return notFound(c);
    const { addon, repo } = found;
    recordEventOnce(
      c,
      sc,
      repo,
      addon,
      { kind: "manifest" },
      `manifest:${addon.id}`,
      MANIFEST_DEDUPE_S,
    );
    c.header("Cache-Control", "no-cache");
    // the same for every addon whatever its settings (src/worker/browse/manifest.ts)
    return c.json(buildManifest(addon, originOf(c), sc.now()));
  });

  /** a status-row-only answer: short-lived, so the list recovers once the cause is fixed */
  const noticeOnly = (c: C, notice: StreamNotice, addonName: string) => {
    c.header("Cache-Control", `private, max-age=${EMPTY_STREAM_CACHE_MAX_AGE_S}`);
    return c.json({
      streams: [noticeStream(notice, originOf(c), addonName)],
      cacheMaxAge: EMPTY_STREAM_CACHE_MAX_AGE_S,
    });
  };

  r.get("/:token/stream/:type/:id", async (c) => {
    const found = await load(c);
    if (!found) {
      // a switched-off addon says so (the token proves it was shared with this person)
      const off = await disabledAddon(c);
      return off ? noticeOnly(c, { kind: "disabled" }, off.name) : notFound(c);
    }
    const { addon, repo } = found;
    const type = c.req.param("type");
    const rawId = (c.req.param("id") ?? "").replace(/\.json$/, "");
    const library = await fslibStreams(c, sc, found, type, rawId);
    if (library) return library;
    const parsed = type ? sc.deps.integrations.parseMediaRequest(type, rawId) : null;
    if (!parsed) return c.json({ streams: [] });
    const req = await animeRequest(c, sc, parsed);
    if (!req) return c.json({ streams: [] });

    const opened = await openAccount(c.env, repo, addon.debridAccountId);
    if (!opened.ok) {
      recordEvent(c, sc, repo, addon, {
        ...mediaFields(req),
        kind: "error",
        detail: opened.message,
      });
      return noticeOnly(c, { kind: "no-account" }, addon.name);
    }
    const out = await searchStreams({
      addon,
      account: opened.account,
      req,
      env: c.env,
      deps: sc.deps,
      origin: originOf(c),
      signal: c.req.raw.signal,
      now: () => sc.now(),
      background: (work) => defer(c, work),
      failedHashes: (hashes) => repo.failedHashes(hashes, new Date(sc.now()).toISOString()),
      repo,
      packPin: (titleId) => repo.packPin(addon.id, titleId, pinSince(sc.now())),
    });
    // TorBox Pro: cached Usenet rows after the leading cached torrent rows (usenet-streams.ts)
    const usenet = out.meta
      ? await usenetStreams({
          addon,
          account: opened.account,
          req,
          meta: out.meta,
          env: c.env,
          deps: sc.deps,
          origin: originOf(c),
          signal: c.req.raw.signal,
        })
      : null;
    if (usenet?.streams.length) {
      const at = usenetInsertAt(out.previewRows.map((r) => r.cached));
      out.streams.splice(at, 0, ...usenet.streams);
    }
    const fields = { ...mediaFields(req), imdbId: req.imdbId ?? out.meta?.imdbId ?? null };
    if (usenet?.warning) {
      recordEvent(c, sc, repo, addon, { ...fields, kind: "error", detail: usenet.warning });
    }
    recordEvent(c, sc, repo, addon, {
      ...fields,
      kind: "search",
      title: out.meta?.title ?? null,
      detail: String(out.streams.length),
    });
    // warnings of a cached result were recorded when it was computed
    if (!out.fromCache) {
      for (const w of out.warnings)
        recordEvent(c, sc, repo, addon, { ...fields, kind: "error", detail: w });
    }
    const notice = searchNotice({
      streams: out.streams.length,
      found: out.matched ?? out.totalFound,
      debridIssue: out.debridIssue,
      provider: opened.account.provider,
    });
    if (notice) {
      c.header("Cache-Control", `private, max-age=${EMPTY_STREAM_CACHE_MAX_AGE_S}`);
      return c.json({
        streams: [noticeStream(notice, originOf(c), addon.name), ...out.streams],
        cacheMaxAge: EMPTY_STREAM_CACHE_MAX_AGE_S,
      });
    }
    const maxAge = FRESHNESS[out.freshness].clientMaxAgeS;
    c.header("Cache-Control", `private, max-age=${maxAge}, stale-if-error=${STREAM_STALE_ERROR_S}`);
    return c.json({ streams: out.streams, cacheMaxAge: maxAge, staleError: STREAM_STALE_ERROR_S });
  });

  const catalog = async (c: C) => {
    const found = await load(c);
    return found ? browseCatalog(c, sc, found) : notFound(c);
  };
  r.get("/:token/catalog/:type/:id", catalog);
  r.get("/:token/catalog/:type/:id/:extra", catalog);

  r.get("/:token/meta/:type/:id", async (c) => {
    const found = await load(c);
    return (found && (await browseMeta(c, sc, found))) || notFound(c);
  });

  const play = playHandler(sc, load);
  r.get("/:token/play/:hash/:name?", async (c) => (await play(c)) ?? notFound(c));
  const usenetPlay = usenetPlayHandler(sc, load);
  r.get("/:token/usenet/:hash/:name?", async (c) => (await usenetPlay(c)) ?? notFound(c));

  return r;
}

/**
 * kitsu:/mal:/anilist: ids (a kitsuId, or MAL/AniList ids in req.anime) → IMDb/TVDB ids + TVDB
 * numbering; other requests pass through. Null: unmappable.
 */
async function animeRequest(c: C, sc: ServerCtx, req: MediaRequest): Promise<MediaRequest | null> {
  if (req.kitsuId == null && req.anime == null) return req;
  const integ = sc.deps.integrations;
  if (!integ.resolveKitsu) return null;
  try {
    return await integ.resolveKitsu(req, {
      meta: integ.createMetaProvider(metaConfig(c.env)),
      cache: c.env.CACHE,
      background: (work) => defer(c, work),
    });
  } catch {
    // Kitsu / the id dataset unreachable: no streams this time (the client retries later)
    return null;
  }
}

function mediaFields(req: MediaRequest) {
  return {
    mediaType: req.type,
    imdbId: req.imdbId,
    season: req.season,
    episode: req.episode,
  };
}
