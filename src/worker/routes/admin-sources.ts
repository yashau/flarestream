/**
 * Admin API: torrent sources (/api/sources). Secrets are encrypted at rest (ENCRYPTION_KEY),
 * write-only (only a hint is returned) and never logged. The Prowlarr from Worker secrets
 * and the built-in learned database are listed read-only.
 */
import { Hono } from "hono";
import {
  SOURCE_CONFIG_SCHEMAS,
  SOURCE_KIND_INFO,
  sourceInputSchema,
  sourcePatchSchema,
  type SourceKind,
  type SourceTestResult,
} from "@shared/sources.ts";
import type { MediaMeta, MediaRequest } from "../core/types.ts";
import type { SourceRecord } from "../db/source-store.ts";
import { EncryptionKeyError, encryptSecret, newId } from "../lib/crypto.ts";
import { errorMessage, redact, type HonoEnv } from "../lib/env.ts";
import { MAX_OUTBOUND_CONNECTIONS } from "../lib/http.ts";
import { createLearnedLookup } from "../sources/learned.ts";
import { loadSources, sourceDto, sourceDtos } from "../sources/load.ts";
import { createConnectionPool, pooledCache } from "../sources/pool.ts";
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

const readOnly = (id: string) => id.startsWith("env:") || id.startsWith("builtin:");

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

  r.get("/", async (c) => c.json(sourceDtos(c.env, await sc.repo(c.env).listSources())));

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
    if (!(await sc.repo(c.env).deleteSource(id))) return apiError(c, 404, "source not found");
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
      learned: id.startsWith("builtin:"),
    });
    const source = loaded.sources.find((s) => s.spec.id === id);
    if (!source) {
      const why = loaded.warnings[0] ?? "source not found";
      return loaded.warnings.length > 0 ? c.json(failed(why, 0)) : apiError(c, 404, why);
    }
    const pool = createConnectionPool(MAX_OUTBOUND_CONNECTIONS);
    const started = sc.now();
    const secrets = [source.spec.secret ?? ""].filter(Boolean);
    try {
      const provider = source.create({
        fetch: pool.fetch,
        cache: pooledCache(c.env.CACHE, pool),
        debrid: null,
        learned: createLearnedLookup(repo),
        now: () => sc.now(),
      });
      const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(source.timeoutMs)]);
      const results = await provider.search(SOURCE_TEST_META, SOURCE_TEST_REQ, signal);
      const res: SourceTestResult = {
        ok: true,
        results: results.length,
        withHash: results.filter((x) => x.infoHash).length,
        latencyMs: Math.max(0, sc.now() - started),
        error: null,
        sample: results.slice(0, SAMPLE_TITLES).map((x) => x.title),
      };
      return c.json(res);
    } catch (err) {
      const msg = redact(errorMessage(err), c.env, secrets);
      return c.json(failed(msg, Math.max(0, sc.now() - started)));
    }
  });

  return r;
}

function failed(error: string, latencyMs: number): SourceTestResult {
  return { ok: false, results: 0, withHash: 0, latencyMs, error, sample: [] };
}
