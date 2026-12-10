/**
 * Admin API: instance info + integration probes (TMDB, IMDb keyless, TVDB, Prowlarr).
 */
import { Hono } from "hono";
import type { InstanceInfo, IntegrationStatus } from "@shared/api.ts";
import type { MediaMeta, MediaRequest } from "../core/types.ts";
import {
  errorMessage,
  metaConfig,
  prowlarrConfig,
  redact,
  tmdbKey,
  tvdbKey,
  type AppEnv,
  type HonoEnv,
} from "../lib/env.ts";
import type { ServerCtx } from "./context.ts";

export const PROBE_TIMEOUT_MS = 8_000;
export const IMDB_DETAIL = "keyless (IMDb suggestions + Cinemeta)";

/** well-known title used for probes */
const PROBE_REQ: MediaRequest = {
  type: "movie",
  rawId: "tt0111161",
  imdbId: "tt0111161",
  tmdbId: 278,
  season: null,
  episode: null,
};
/** Breaking Bad S01E01 by TheTVDB id */
export const TVDB_PROBE_REQ: MediaRequest = {
  type: "series",
  rawId: "tvdb:81189:1:1",
  imdbId: null,
  tmdbId: null,
  tvdbId: 81189,
  season: 1,
  episode: 1,
};
const PROBE_META: MediaMeta = {
  type: "movie",
  imdbId: "tt0111161",
  tmdbId: 278,
  title: "The Shawshank Redemption",
  aliases: [],
  year: 1994,
};

function status(configured: boolean, detail?: string): IntegrationStatus {
  return { configured, ok: null, detail: detail ?? (configured ? "configured" : "not configured") };
}

export function instanceInfo(env: AppEnv, user: string): InstanceInfo {
  return {
    user,
    integrations: {
      tmdb: status(Boolean(tmdbKey(env))),
      imdb: status(true, IMDB_DETAIL),
      tvdb: status(Boolean(tvdbKey(env))),
      prowlarr: status(prowlarrConfig(env) !== null),
    },
  };
}

async function probe(
  env: AppEnv,
  base: IntegrationStatus,
  run: (signal: AbortSignal) => Promise<string>,
): Promise<IntegrationStatus> {
  if (!base.configured) return base;
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  try {
    const detail = await Promise.race([
      run(signal),
      new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(new Error("timed out")), { once: true });
      }),
    ]);
    return { configured: true, ok: true, detail };
  } catch (err) {
    return { configured: true, ok: false, detail: redact(errorMessage(err), env) };
  }
}

export function instanceRoutes(sc: ServerCtx) {
  const r = new Hono<HonoEnv>();
  const { integrations } = sc.deps;

  r.get("/", (c) => c.json(instanceInfo(c.env, c.get("userEmail"))));

  r.post("/test", async (c) => {
    const env = c.env;
    const info = instanceInfo(env, c.get("userEmail"));
    const resolveWith = async (tmdb: string) => {
      const meta = await integrations.createMetaProvider({ tmdbKey: tmdb }).resolve(PROBE_REQ);
      if (!meta) throw new Error("no metadata returned for a well-known title");
      return `resolved "${meta.title}"`;
    };
    const [tmdb, imdb, tvdb, prowlarr] = await Promise.all([
      probe(env, info.integrations.tmdb, () => resolveWith(tmdbKey(env) ?? "")),
      // keyless path: no TMDB key, so the provider must fall back to IMDb/Cinemeta
      probe(env, info.integrations.imdb, async () => `${IMDB_DETAIL}: ${await resolveWith("")}`),
      // TVDB only: a tvdb: id with no TMDB key can only be resolved through TheTVDB
      probe(env, info.integrations.tvdb, async () => {
        const { tvdbKey: key, tvdbPin: pin } = metaConfig(env);
        const meta = await integrations
          .createMetaProvider({
            tmdbKey: "",
            ...(key ? { tvdbKey: key } : {}),
            ...(pin ? { tvdbPin: pin } : {}),
          })
          .resolve(TVDB_PROBE_REQ);
        if (!meta) throw new Error("no metadata returned for a well-known series");
        return `resolved "${meta.title}"`;
      }),
      probe(env, info.integrations.prowlarr, async (signal) => {
        const cfg = prowlarrConfig(env);
        if (!cfg) throw new Error("not configured");
        const results = await integrations
          .createProwlarrSource(cfg)
          .search(PROBE_META, PROBE_REQ, signal);
        return `${results.length} results for "${PROBE_META.title}"`;
      }),
    ]);
    const res: InstanceInfo = { ...info, integrations: { tmdb, imdb, tvdb, prowlarr } };
    return c.json(res);
  });

  return r;
}
