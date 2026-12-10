/**
 * Admin API: library clean-up of a debrid account (src/worker/library-cleanup.ts).
 *   GET  /api/accounts/:id/cleanup/settings        → CleanupSetting
 *   PUT  /api/accounts/:id/cleanup/settings        ← CleanupSetting (opt-in daily removal)
 *   GET  /api/accounts/:id/cleanup?mode=           → CleanupPreview (dry run)
 *   POST /api/accounts/:id/cleanup                 ← {mode, itemIds} → CleanupRunResult
 * Only torrents FlareStream added by playback are ever listed or removed. Admins only; the root
 * admin's accounts by the root only (root-accounts.ts, 409 root_protected).
 */
import { Hono, type MiddlewareHandler } from "hono";
import {
  CLEANUP_MODES,
  cleanupRunSchema,
  cleanupSettingSchema,
  type CleanupMode,
  type CleanupPreview,
  type CleanupSetting,
} from "@shared/library-cleanup.ts";
import { requireAdmin } from "../auth/users.ts";
import { PROVIDER_NAMES } from "../debrid/common.ts";
import { createLibraryAdmin } from "../debrid/library-admin.ts";
import { debridCapabilities } from "../debrid/registry.ts";
import { errorMessage, redact, type HonoEnv } from "../lib/env.ts";
import type { CleanupInput } from "../library-cleanup.ts";
import { planCleanup, runCleanup } from "../library-cleanup.ts";
import { apiError, parseBody, type C, type ServerCtx } from "./context.ts";
import { openAccount } from "./debrid-account.ts";
import { guardRootAccount } from "./root-accounts.ts";

function modeOf(v: string | undefined): CleanupMode | null {
  return CLEANUP_MODES.find((m) => m === v) ?? null;
}

export function cleanupRoutes(sc: ServerCtx) {
  const r = new Hono<HonoEnv>();

  /** the root admin's accounts are cleaned up by the root only (root-accounts.ts) */
  const rootLock: MiddlewareHandler<HonoEnv> = async (c, next) => {
    const account = await sc.repo(c.env).getAccount(c.req.param("id") ?? "");
    const locked = account ? guardRootAccount(c, account, "clean up") : null;
    if (locked) return locked;
    await next();
  };

  /** the clean-up input for the account, or an error response */
  async function input(
    c: C,
    mode: CleanupMode,
  ): Promise<{ ok: true; input: CleanupInput; apiKey: string } | { ok: false; res: Response }> {
    const repo = sc.repo(c.env);
    const id = c.req.param("id") ?? "";
    const opened = await openAccount(c.env, repo, id);
    if (!opened.ok) {
      const missing = opened.message === "debrid account not found";
      return { ok: false, res: apiError(c, missing ? 404 : 500, opened.message) };
    }
    const { provider, apiKey } = opened.account;
    if (!debridCapabilities(provider).libraryCleanup) {
      return {
        ok: false,
        res: apiError(c, 400, `${PROVIDER_NAMES[provider]} accounts can't be cleaned up`),
      };
    }
    const admin = (sc.deps.libraryAdmin ?? createLibraryAdmin)(provider, apiKey);
    const setting = await repo.getCleanupSetting(id);
    return {
      ok: true,
      apiKey,
      input: { repo, accountId: id, admin, mode, days: setting.days, nowMs: sc.now() },
    };
  }

  r.get("/:id/cleanup/settings", requireAdmin, rootLock, async (c) => {
    const repo = sc.repo(c.env);
    const id = c.req.param("id");
    if (!(await repo.getAccount(id))) return apiError(c, 404, "debrid account not found");
    const body: CleanupSetting = await repo.getCleanupSetting(id);
    return c.json(body);
  });

  r.put("/:id/cleanup/settings", requireAdmin, rootLock, async (c) => {
    const body = await parseBody(c, cleanupSettingSchema);
    if (!body.ok) return body.res;
    const repo = sc.repo(c.env);
    const id = c.req.param("id");
    if (!(await repo.getAccount(id))) return apiError(c, 404, "debrid account not found");
    await repo.setCleanupSetting(id, body.data);
    return c.json(body.data);
  });

  r.get("/:id/cleanup", requireAdmin, rootLock, async (c) => {
    const mode = modeOf(c.req.query("mode"));
    if (!mode) return apiError(c, 400, `mode must be one of ${CLEANUP_MODES.join(", ")}`);
    const got = await input(c, mode);
    if (!got.ok) return got.res;
    try {
      const plan = await planCleanup(got.input);
      const body: CleanupPreview = { mode, entries: plan.entries };
      return c.json(body);
    } catch (err) {
      return apiError(c, 502, redact(errorMessage(err), c.env, [got.apiKey]));
    }
  });

  r.post("/:id/cleanup", requireAdmin, rootLock, async (c) => {
    const body = await parseBody(c, cleanupRunSchema);
    if (!body.ok) return body.res;
    const got = await input(c, body.data.mode);
    if (!got.ok) return got.res;
    try {
      const out = await runCleanup(got.input, new Set(body.data.itemIds));
      return c.json({
        ...out,
        failed: out.failed.map((f) => ({
          ...f,
          error: redact(f.error, c.env, [got.apiKey]),
        })),
      });
    } catch (err) {
      return apiError(c, 502, redact(errorMessage(err), c.env, [got.apiKey]));
    }
  });

  return r;
}
