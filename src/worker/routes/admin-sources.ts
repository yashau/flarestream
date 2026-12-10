/**
 * Admin API: torrent sources (/api/sources). Secrets are encrypted at rest (ENCRYPTION_KEY),
 * write-only (only a hint is returned) and never logged. The built-in learned
 * database is listed read-only.
 */
import { Hono } from "hono";
import type { FilterProfile } from "@shared/filters.ts";
import {
  LEARNED_SOURCE_ID,
  LIBRARY_SOURCE_ID,
  SOURCE_CONFIG_SCHEMAS,
  SOURCE_KIND_INFO,
  sourceInputSchema,
  sourcePatchSchema,
  type SourceKind,
  type SourceLastTest,
  type SourceTestResult,
} from "@shared/sources.ts";
import type { MediaMeta, MediaRequest } from "../core/types.ts";
import type { Repo } from "../db/repo.ts";
import type { SourceRecord } from "../db/source-store.ts";
import { EncryptionKeyError, encryptSecret, newId } from "../lib/crypto.ts";
import { errorMessage, redact, type AppEnv, type HonoEnv } from "../lib/env.ts";
import { MAX_OUTBOUND_CONNECTIONS } from "../lib/http.ts";
import { buildSourceContext } from "../sources/context.ts";
import { loadSources, sourceDto, sourceDtos, type LoadedSource } from "../sources/load.ts";
import { createConnectionPool } from "../sources/pool.ts";
import { addonBase } from "../sources/stremio-addon.ts";
import { apiError, isoNow, parseBody, type C, type ServerCtx } from "./context.ts";

/** sample search for POST /api/sources/:id/test (a well-indexed film; no metadata lookup) */
export const SOURCE_TEST_META: MediaMeta = {
  type: "movie",
  imdbId: "tt0111161",
  tmdbId: 278,
  title: "The Shawshank Redemption",
  aliases: [],
  year: 1994,
  /** what TMDB translations give, so /test runs Rutor's and Comando's localized searches */
  localTitles: { "ru-RU": "Побег из Шоушенка", "pt-BR": "Um Sonho de Liberdade" },
};
const SOURCE_TEST_REQ: MediaRequest = {
  type: "movie",
  rawId: "tt0111161",
  imdbId: "tt0111161",
  tmdbId: null,
  season: null,
  episode: null,
};
const SAMPLE_TITLES = 5;

export interface SourceTestSample {
  meta: MediaMeta;
  req: MediaRequest;
}

/**
 * an anime episode SeaDex lists public releases for (AniList 154587, AniDB 17617) and the
 * anime trackers have plenty of
 */
const ANIME_TEST_SAMPLE: SourceTestSample = {
  meta: {
    type: "series",
    imdbId: null,
    tmdbId: null,
    title: "Sousou no Frieren",
    aliases: ["Frieren: Beyond Journey's End"],
    year: 2023,
    anilistId: 154587,
    anidbId: 17617,
    absoluteEpisode: 5,
  },
  req: {
    type: "series",
    rawId: "anilist:154587:5",
    imdbId: null,
    tmdbId: null,
    season: 1,
    episode: 5,
  },
};

/**
 * a TV episode for the series-only kinds (EZTV lists this show under its IMDb id, and the
 * episode sits on the second page of its list)
 */
const SERIES_TEST_SAMPLE: SourceTestSample = {
  meta: {
    type: "series",
    imdbId: "tt11280740",
    tmdbId: 95396,
    title: "Severance",
    aliases: [],
    year: 2022,
  },
  req: {
    type: "series",
    rawId: "tt11280740:1:1",
    imdbId: "tt11280740",
    tmdbId: null,
    season: 1,
    episode: 1,
  },
};

/** per-kind sample search for /test; kinds not listed search SOURCE_TEST_META (a film) */
export const SOURCE_TEST_SAMPLES: Partial<Record<SourceKind, SourceTestSample>> = {
  seadex: ANIME_TEST_SAMPLE,
  animetosho: ANIME_TEST_SAMPLE,
  nekobt: ANIME_TEST_SAMPLE,
  tokyotosho: ANIME_TEST_SAMPLE,
  eztv: SERIES_TEST_SAMPLE,
};

export function testSample(kind: SourceKind): SourceTestSample {
  return SOURCE_TEST_SAMPLES[kind] ?? { meta: SOURCE_TEST_META, req: SOURCE_TEST_REQ };
}

const readOnly = (id: string) => id.startsWith("builtin:");

/** recognition hint: the host for URL secrets, else the last 4 characters */
export function secretHint(kind: SourceKind, secret: string): string {
  if (kind === "stremio-addon") {
    try {
      return new URL(secret).host;
    } catch {
      return "";
    }
  }
  return secret.slice(-4);
}

type Checked = { ok: true; config: Record<string, unknown> } | { ok: false; error: string };

function checkConfig(kind: SourceKind, config: unknown): Checked {
  const parsed = SOURCE_CONFIG_SCHEMAS[kind].safeParse(config);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: `config.${issue?.path.join(".") ?? ""}: ${issue?.message ?? ""}` };
  }
  return { ok: true, config: parsed.data as Record<string, unknown> };
}

function checkSecret(kind: SourceKind, secret: string | null): string | null {
  const info = SOURCE_KIND_INFO[kind];
  if (info.secret === "required" && !secret) return `${info.secretLabel} is required`;
  if (info.secret === "none" && secret) return "this kind takes no secret";
  if (kind === "stremio-addon" && secret) {
    try {
      addonBase(secret);
    } catch {
      return "the addon URL must be an http(s) URL";
    }
  }
  return null;
}

export function sourceRoutes(sc: ServerCtx) {
  const r = new Hono<HonoEnv>();

  const seal = async (c: C, kind: SourceKind, secret: string | null) =>
    secret
      ? {
          secretEnc: await encryptSecret(secret, c.env.ENCRYPTION_KEY),
          keyHint: secretHint(kind, secret),
        }
      : { secretEnc: null, keyHint: null };

  r.get("/", async (c) => {
    const [records, tests] = await Promise.all([
      sc.repo(c.env).listSources(),
      implicitTests(c.env),
    ]);
    return c.json(sourceDtos(records, tests));
  });

  r.post("/", async (c) => {
    const body = await parseBody(c, sourceInputSchema);
    if (!body.ok) return body.res;
    const { kind, name, enabled, position, config, secret = null } = body.data;
    const checked = checkConfig(kind, config);
    if (!checked.ok) return apiError(c, 400, checked.error);
    const secretProblem = checkSecret(kind, secret);
    if (secretProblem) return apiError(c, 400, secretProblem);
    const repo = sc.repo(c.env);
    const existing = await repo.listSources();
    const now = isoNow(sc);
    let sealed: Awaited<ReturnType<typeof seal>>;
    try {
      sealed = await seal(c, kind, secret);
    } catch (err) {
      if (err instanceof EncryptionKeyError) return apiError(c, 500, err.message);
      throw err;
    }
    const rec: SourceRecord = {
      id: newId(),
      kind,
      name,
      enabled,
      position: position ?? Math.max(-1, ...existing.map((s) => s.position)) + 1,
      config: checked.config,
      ...sealed,
      createdAt: now,
      updatedAt: now,
    };
    await repo.insertSource(rec);
    return c.json(sourceDto(rec), 201);
  });

  r.patch("/:id", async (c) => {
    const id = c.req.param("id");
    if (readOnly(id)) return apiError(c, 403, "this source is built in and cannot be changed");
    const body = await parseBody(c, sourcePatchSchema);
    if (!body.ok) return body.res;
    const repo = sc.repo(c.env);
    const prev = await repo.getSource(id);
    if (!prev) return apiError(c, 404, "source not found");
    const p = body.data;
    const checked = checkConfig(prev.kind, p.config ?? prev.config);
    if (!checked.ok) return apiError(c, 400, checked.error);
    let next: SourceRecord = {
      ...prev,
      name: p.name ?? prev.name,
      enabled: p.enabled ?? prev.enabled,
      position: p.position ?? prev.position,
      config: checked.config,
      updatedAt: isoNow(sc),
    };
    if (p.secret !== undefined) {
      const problem = checkSecret(prev.kind, p.secret);
      if (problem) return apiError(c, 400, problem);
      try {
        next = { ...next, ...(await seal(c, prev.kind, p.secret)) };
      } catch (err) {
        if (err instanceof EncryptionKeyError) return apiError(c, 500, err.message);
        throw err;
      }
    }
    if (!(await repo.updateSource(next))) return apiError(c, 404, "source not found");
    return c.json(sourceDto(next));
  });

  r.delete("/:id", async (c) => {
    const id = c.req.param("id");
    if (readOnly(id)) return apiError(c, 403, "this source is built in and cannot be deleted");
    const repo = sc.repo(c.env);
    if (!(await repo.deleteSource(id))) return apiError(c, 404, "source not found");
    await forgetSourceInFilters(repo, id, isoNow(sc));
    return c.json({ ok: true });
  });

  r.post("/:id/test", async (c) => {
    const id = c.req.param("id");
    const repo = sc.repo(c.env);
    const rec = readOnly(id) ? null : await repo.getSource(id);
    if (!readOnly(id) && !rec) return apiError(c, 404, "source not found");
    // the stored source even when disabled: testing is how you check it before enabling
    const loaded = await loadSources({
      env: c.env,
      integrations: sc.deps.integrations,
      records: rec ? [{ ...rec, enabled: true }] : [],
      selection: [id],
      learned: id === LEARNED_SOURCE_ID,
      library: id === LIBRARY_SOURCE_ID,
    });
    const source = loaded.sources.find((s) => s.spec.id === id);
    if (!source && loaded.warnings.length === 0) return apiError(c, 404, "source not found");
    const res = source
      ? await sampleSearch(c, source, repo)
      : failed(loaded.warnings[0] ?? "source not found", 0);
    const last: SourceLastTest = { ...res, at: isoNow(sc) };
    try {
      if (rec) await repo.setSourceLastTest(id, last);
      else {
        await c.env.CACHE.put(implicitTestKey(id), JSON.stringify(last), {
          expirationTtl: LAST_TEST_TTL_S,
        });
      }
    } catch {
      // the result is still returned; only the "last test" note is lost
    }
    return c.json(res);
  });

  async function sampleSearch(c: C, source: LoadedSource, repo: Repo): Promise<SourceTestResult> {
    const pool = createConnectionPool(MAX_OUTBOUND_CONNECTIONS);
    const started = sc.now();
    const secrets = [source.spec.secret ?? ""].filter(Boolean);
    try {
      const provider = source.create(
        buildSourceContext({ env: c.env, pool, repo, debrid: null, now: () => sc.now() }),
      );
      const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(source.timeoutMs)]);
      const sample = testSample(source.spec.kind);
      const results = await provider.search(sample.meta, sample.req, signal);
      return {
        ok: true,
        results: results.length,
        withHash: results.filter((x) => x.infoHash).length,
        latencyMs: Math.max(0, sc.now() - started),
        error: null,
        sample: results.slice(0, SAMPLE_TITLES).map((x) => x.title),
      };
    } catch (err) {
      const msg = redact(errorMessage(err), c.env, secrets);
      return failed(msg, Math.max(0, sc.now() - started));
    }
  }

  return r;
}

/** implicit sources have no D1 row: their last test lives in KV this long */
export const LAST_TEST_TTL_S = 90 * 86_400;
const implicitTestKey = (id: string) => `source-last-test:${id}`;

async function implicitTests(env: AppEnv): Promise<Record<string, SourceLastTest | null>> {
  const ids = [LEARNED_SOURCE_ID, LIBRARY_SOURCE_ID];
  const tests = await Promise.all(
    ids.map((id) => env.CACHE.get<SourceLastTest>(implicitTestKey(id), "json").catch(() => null)),
  );
  return Object.fromEntries(ids.map((id, i) => [id, tests[i] ?? null]));
}

/**
 * Drops a deleted source id from every template's and addon's `filters.sources`; a list left
 * empty is removed (back to "every enabled source").
 */
export async function forgetSourceInFilters(repo: Repo, id: string, now: string): Promise<void> {
  const strip = (f: FilterProfile): FilterProfile | null => {
    if (!f.sources?.includes(id)) return null;
    const rest = f.sources.filter((s) => s !== id);
    if (rest.length > 0) return { ...f, sources: rest };
    const without = { ...f };
    delete without.sources;
    return without;
  };
  for (const t of await repo.listTemplates()) {
    const filters = strip(t.filters);
    if (filters) await repo.updateTemplate({ ...t, filters, updatedAt: now });
  }
  for (const a of await repo.listAddons()) {
    const filters = strip(a.filters);
    if (filters) await repo.updateAddon({ ...a, filters, updatedAt: now });
  }
}

function failed(error: string, latencyMs: number): SourceTestResult {
  return { ok: false, results: 0, withHash: 0, latencyMs, error, sample: [] };
}
