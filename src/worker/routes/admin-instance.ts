/**
 * Admin API: instance info + integration probes. TMDB, IMDb (keyless) and TVDB resolve a known
 * title through the meta provider; MyAnimeList, fanart.tv and MDBList run their provider checks
 * (diagnostics/apis.ts), MDBList only while its quota pause is off.
 */
import { Hono } from "hono";
import type { InstanceInfo, IntegrationStatus } from "@shared/api.ts";
import type { ProviderCheck } from "@shared/diagnostics.ts";
import { mdblistPausedUntil } from "../browse/ratings/mdblist.ts";
import type { MediaRequest } from "../core/types.ts";
import { apiProbes } from "../diagnostics/apis.ts";
import { runProbes } from "../diagnostics/probe.ts";
import {
  errorMessage,
  fanartKey,
  malClientId,
  mdblistKey,
  metaConfig,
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
      ...optionalKeys(env),
    },
  };
}

/** The optional browse keys: configured flags only (no network calls). */
export function optionalKeys(env: AppEnv) {
  return {
    mal: status(
      Boolean(malClientId(env)),
      malClientId(env) ? "configured" : "not configured (keyless fallback)",
    ),
    fanart: status(
      Boolean(fanartKey(env)),
      fanartKey(env) ? "configured" : "not configured (TMDB artwork)",
    ),
    mdblist: status(
      Boolean(mdblistKey(env)),
      mdblistKey(env) ? "configured" : "not configured (no list slots or ratings line)",
    ),
  };
}

type OptionalName = keyof ReturnType<typeof optionalKeys>;

/** what each check looked at, added to a passing count ("3 images" → "3 images for …") */
const CHECKED_TITLE: Record<OptionalName, string> = {
  mal: "",
  fanart: " for The Shawshank Redemption",
  mdblist: " for The Shawshank Redemption",
};

function fromCheck(name: OptionalName, check: ProviderCheck | undefined): IntegrationStatus {
  if (!check) return { configured: true, ok: false, detail: "check failed unexpectedly" };
  if (check.verdict === "ok") {
    return { configured: true, ok: true, detail: `${check.detail}${CHECKED_TITLE[name]}` };
  }
  // "skipped" here means the run's request budget ran out: untested rather than failing
  return { configured: true, ok: check.verdict === "skipped" ? null : false, detail: check.detail };
}

function utcMinute(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/**
 * MyAnimeList, fanart.tv and MDBList: one real request each (their provider checks, which look
 * at what came back). MDBList is not called while its daily-quota pause is on. Details never
 * hold a key: the check runner builds them and never copies an answer or an error.
 */
export async function testOptional(
  env: AppEnv,
  opts: { nowMs: number; fetch?: typeof fetch },
): Promise<Record<OptionalName, IntegrationStatus>> {
  const out = optionalKeys(env);
  let run = (Object.keys(out) as OptionalName[]).filter((n) => out[n].configured);
  if (run.includes("mdblist")) {
    const until = await mdblistPausedUntil(env.CACHE);
    if (until > opts.nowMs) {
      run = run.filter((n) => n !== "mdblist");
      out.mdblist = {
        configured: true,
        ok: null,
        detail: `paused until ${utcMinute(until)} (daily quota): not called`,
      };
    }
  }
  const probes = apiProbes(env, opts.nowMs).filter((p) => (run as string[]).includes(p.name));
  if (probes.length === 0) return out;
  const { checks } = await runProbes(probes, opts.fetch ? { fetch: opts.fetch } : {});
  for (const name of run)
    out[name] = fromCheck(
      name,
      checks.find((c) => c.name === name),
    );
  return out;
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

export function instanceRoutes(sc: ServerCtx, opts: { fetch?: typeof fetch } = {}) {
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
    const [tmdb, imdb, tvdb, optional] = await Promise.all([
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
      testOptional(env, { nowMs: sc.now(), fetch: opts.fetch }),
    ]);
    const res: InstanceInfo = {
      ...info,
      integrations: { ...info.integrations, tmdb, imdb, tvdb, ...optional },
    };
    return c.json(res);
  });

  return r;
}
