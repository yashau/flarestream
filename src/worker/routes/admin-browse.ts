/**
 * Admin API: browse preview. Runs one catalog for an addon (with its saved browse settings, or
 * unsaved ones from the editor) and returns the first items, so the admin can check a list
 * slot binding or a region before saving. Never cached, never touches the public routes.
 * Also the anime meta diagnostic (anime-diagnostic.ts).
 */
import { Hono } from "hono";
import {
  BROWSE_PREVIEW_LIMIT,
  browsePreviewInputSchema,
  type BrowsePreviewInput,
  type BrowsePreviewResult,
} from "@shared/api.ts";
import {
  catalogEnabled,
  catalogGenres,
  findCatalog,
  LIBRARY_CATALOG_ID,
  resolveBrowse,
  slotBinding,
  type CatalogDef,
} from "@shared/browse.ts";
import { CATALOG_TIMEOUT_MS, gateReason } from "../browse/dispatch.ts";
import { providerTables, type ProviderTables } from "../browse/providers.ts";
import type { BrowseCtx, CatalogExtraValues } from "../browse/types.ts";
import type { AddonRecord } from "../db/repo.ts";
import { browseKeys, deployVersion, errorMessage, redact, type HonoEnv } from "../lib/env.ts";
import { apiError, defer, originOf, parseBody, type C, type ServerCtx } from "./context.ts";
import { animeMetaDiagnostic } from "./anime-diagnostic.ts";
import { visibleAddon } from "./ownership.ts";
import { requireAdmin } from "../auth/users.ts";
import { addonUrls } from "./urls.ts";

function previewCtx(c: C, sc: ServerCtx, addon: AddonRecord, input: BrowsePreviewInput): BrowseCtx {
  return {
    keys: browseKeys(c.env),
    settings: resolveBrowse(input.browse ?? addon.filters.browse),
    kv: c.env.CACHE,
    edge: sc.edgeCache(c.env),
    origin: originOf(c),
    manifestUrl: addonUrls(originOf(c), addon.token).manifestUrl,
    fetch: (req, init) => fetch(req, init),
    signal: c.req.raw.signal,
    now: sc.now(),
    background: (work) => defer(c, work),
    deployVersion: deployVersion(c.env),
  };
}

function timeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

/** The extras a preview sends: Discover rows default to their first option. */
export function previewExtra(def: CatalogDef, input: BrowsePreviewInput, now: number) {
  const extra: CatalogExtraValues = { genre: null, search: null, skip: 0 };
  if (def.placement === "search") extra.search = input.search?.trim() || null;
  else if (input.genre) extra.genre = input.genre;
  else if (def.placement === "discover") extra.genre = catalogGenres(def, now)[0] ?? null;
  return extra;
}

export async function runBrowsePreview(
  def: CatalogDef,
  input: BrowsePreviewInput,
  ctx: BrowseCtx,
  tables: ProviderTables,
  env: C["env"],
): Promise<BrowsePreviewResult> {
  const started = Date.now();
  const base = { type: def.type, catalog: def.id, name: def.name, items: [], total: 0 };
  const done = (skipped: string | null, extra: Partial<BrowsePreviewResult> = {}) => ({
    ...base,
    skipped,
    tookMs: Math.max(0, Date.now() - started),
    ...extra,
  });
  if (def.id === LIBRARY_CATALOG_ID) return done("library");
  const extra = previewExtra(def, input, ctx.now);
  const enabled = catalogEnabled(ctx.settings, def);
  const gate = gateReason(def, extra, ctx.keys, enabled, ctx.now);
  if (gate) return done(gate);
  const provider = tables.catalogs.get(def.id);
  if (!provider) return done("no provider");
  const slot = def.slot !== undefined ? slotBinding(ctx.settings, def.type, def.slot) : undefined;
  try {
    const page = await timeout(
      provider.list({ def, extra, ...(slot ? { slot } : {}) }, ctx),
      CATALOG_TIMEOUT_MS,
    );
    return done(null, {
      total: page.metas.length,
      items: page.metas.slice(0, BROWSE_PREVIEW_LIMIT).map((m) => ({
        id: m.id,
        name: m.name,
        poster: m.poster ?? null,
        releaseInfo: m.releaseInfo ?? null,
      })),
    });
  } catch (err) {
    return done(null, { error: redact(errorMessage(err), env) });
  }
}

export function browseRoutes(sc: ServerCtx, tables: () => ProviderTables = providerTables) {
  const r = new Hono<HonoEnv>();

  r.post("/:id/browse-preview", async (c) => {
    const addon = await visibleAddon(c, sc.repo(c.env), c.req.param("id"));
    if (!addon) return apiError(c, 404, "addon not found");
    const parsed = await parseBody(c, browsePreviewInputSchema);
    if (!parsed.ok) return parsed.res;
    const input = parsed.data;
    const def = findCatalog(input.type, input.catalog);
    if (!def) return apiError(c, 400, "unknown catalog");
    const ctx = previewCtx(c, sc, addon, input);
    return c.json(await runBrowsePreview(def, input, ctx, tables(), c.env));
  });

  // a diagnostic: admins only
  r.get("/:id/anime-meta", requireAdmin, (c) => animeMetaDiagnostic(c, sc));

  return r;
}
