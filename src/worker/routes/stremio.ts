/**
 * Public Stremio/Nuvio addon routes under /u/:token (Access bypass; the token is the secret).
 */
import { Hono } from "hono";
import type { MediaRequest, PlayTarget, ResolveResult } from "../core/types.ts";
import type { AddonRecord, Repo } from "../db/repo.ts";
import { errorMessage, redact, type HonoEnv } from "../lib/env.ts";
import { renderInstallPage } from "../pages/install.ts";
import { searchStreams } from "../pipeline.ts";
import { apiError, originOf, type C, type ServerCtx } from "./context.ts";
import { openAccount } from "./debrid-account.ts";
import {
  MANIFEST_DEDUPE_S,
  PLAY_DEDUPE_S,
  recordEvent,
  recordEventOnce,
  touchLastSeen,
} from "./events.ts";
import { addonUrls } from "./urls.ts";

export const ADDON_VERSION = "0.1.0";
/** Stremio-side caching hint for non-empty stream lists (seconds); the Worker also caches in KV */
export const STREAM_CACHE_MAX_AGE_S = 5 * 60;
/**
 * When a torrent is still downloading on the debrid service we answer 503 + Retry-After.
 * Set this to a path (e.g. "/static/downloading.mp4") to redirect players to a short
 * "still downloading" video instead, once such an asset exists in public/static/.
 */
export const DOWNLOADING_VIDEO_PATH: string | null = null;
export const DOWNLOADING_RETRY_AFTER_S = 30;

const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;
const HASH_RE = /^[0-9a-fA-F]{40}$/;

export function corsHeaders(headers: Headers): void {
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "*");
}

function notFound(c: C) {
  return apiError(c, 404, "not found");
}

function manifestFor(addon: AddonRecord, origin: string) {
  return {
    id: `dev.flarestream.${addon.id.replace(/-/g, "").slice(0, 12)}`,
    version: ADDON_VERSION,
    name: addon.name,
    description: `Private FlareStream addon for ${addon.recipient}: debrid-cached streams for movies and series.`,
    logo: `${origin}/favicon.svg`,
    resources: ["stream"],
    types: ["movie", "series"],
    idPrefixes: ["tt", "tmdb:", "tvdb:"],
    catalogs: [],
    behaviorHints: { configurable: false, configurationRequired: false },
  };
}

function intParam(v: string | undefined): number | null {
  if (v === undefined || !/^\d{1,5}$/.test(v)) return null;
  return Number(v);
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
    return c.json(manifestFor(addon, originOf(c)));
  });

  r.get("/:token/stream/:type/:id", async (c) => {
    const found = await load(c);
    if (!found) return notFound(c);
    const { addon, repo } = found;
    const type = c.req.param("type");
    const rawId = (c.req.param("id") ?? "").replace(/\.json$/, "");
    const req = type ? sc.deps.integrations.parseMediaRequest(type, rawId) : null;
    if (!req) return c.json({ streams: [] });

    const opened = await openAccount(c.env, repo, addon.debridAccountId);
    if (!opened.ok) {
      recordEvent(c, sc, repo, addon, {
        ...mediaFields(req),
        kind: "error",
        detail: opened.message,
      });
      return c.json({ streams: [] });
    }
    const out = await searchStreams({
      addon,
      account: opened.account,
      req,
      env: c.env,
      deps: sc.deps,
      origin: originOf(c),
      signal: c.req.raw.signal,
    });
    const fields = { ...mediaFields(req), imdbId: req.imdbId ?? out.meta?.imdbId ?? null };
    recordEvent(c, sc, repo, addon, {
      ...fields,
      kind: "search",
      title: out.meta?.title ?? null,
      detail: String(out.streams.length),
    });
    for (const w of out.warnings)
      recordEvent(c, sc, repo, addon, { ...fields, kind: "error", detail: w });
    if (out.streams.length === 0) {
      c.header("Cache-Control", "no-store");
      return c.json({ streams: [] });
    }
    c.header("Cache-Control", `max-age=${STREAM_CACHE_MAX_AGE_S}, private`);
    return c.json({ streams: out.streams, cacheMaxAge: STREAM_CACHE_MAX_AGE_S });
  });

  r.get("/:token/play/:hash/:name?", async (c) => {
    const found = await load(c);
    if (!found) return notFound(c);
    const { addon, repo } = found;
    const hash = c.req.param("hash") ?? "";
    if (!HASH_RE.test(hash)) return notFound(c);
    const name = c.req.param("name") ?? null;
    const season = intParam(c.req.query("s"));
    const episode = intParam(c.req.query("e"));
    const target: PlayTarget = {
      infoHash: hash.toLowerCase(),
      type: season !== null && episode !== null ? "series" : "movie",
      season,
      episode,
      fileId: c.req.query("f") || null,
      title: name,
    };
    const fields = { mediaType: target.type, season, episode } as const;
    const fail = (message: string) => {
      recordEvent(c, sc, repo, addon, { ...fields, kind: "error", detail: message });
      return apiError(c, 502, "could not resolve this stream");
    };

    const opened = await openAccount(c.env, repo, addon.debridAccountId);
    if (!opened.ok) return fail(opened.message);
    const { account } = opened;
    let result: ResolveResult;
    try {
      const debrid = sc.deps.integrations.createDebridProvider(account.provider, account.apiKey, {
        selectFile: (files, target) => sc.deps.engine.selectFile(files, target),
        cache: c.env.CACHE,
      });
      result = await debrid.resolve(target);
    } catch (err) {
      return fail(redact(`play failed: ${errorMessage(err)}`, c.env, [account.apiKey]));
    }
    if (result.status === "error") {
      return fail(redact(`play failed: ${result.message}`, c.env, [account.apiKey]));
    }
    if (result.status === "downloading") {
      if (DOWNLOADING_VIDEO_PATH) return c.redirect(`${originOf(c)}${DOWNLOADING_VIDEO_PATH}`, 302);
      const pct = result.progress === null ? "" : ` (${Math.round(result.progress)}%)`;
      c.header("Retry-After", String(DOWNLOADING_RETRY_AFTER_S));
      c.header("Cache-Control", "no-store");
      return c.text(`Still downloading on the debrid service${pct}. Try again in a minute.`, 503);
    }
    const release = result.filename ?? name;
    recordEventOnce(
      c,
      sc,
      repo,
      addon,
      {
        ...fields,
        kind: "play",
        title: release ? sc.deps.engine.parseRelease(release).title || null : null,
        detail: release,
      },
      // episode included so distinct episodes of one season pack count separately
      `play:${addon.id}:${target.infoHash}:${season ?? ""}:${episode ?? ""}`,
      PLAY_DEDUPE_S,
    );
    c.header("Cache-Control", "no-store");
    return c.redirect(result.url, 302);
  });

  return r;
}

function mediaFields(req: MediaRequest) {
  return {
    mediaType: req.type,
    imdbId: req.imdbId,
    season: req.season,
    episode: req.episode,
  };
}
