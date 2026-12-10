/**
 * Admin API: debrid accounts and filter templates.
 */
import { Hono } from "hono";
import {
  createAccountSchema,
  REALDEBRID_MAX_ADDONS,
  REALDEBRID_MAX_ADDONS_MESSAGE,
  templateInputSchema,
  updateAccountSchema,
  type AccountTestResult,
  type Template,
} from "@shared/api.ts";
import type { AccountRecord } from "../db/repo.ts";
import { EncryptionKeyError, encryptSecret, newId } from "../lib/crypto.ts";
import { errorMessage, redact, type HonoEnv } from "../lib/env.ts";
import { initialMaxAddons, sealNewAccount } from "./account-capacity.ts";
import { apiError, isoNow, parseBody, type ServerCtx } from "./context.ts";
import { openAccount } from "./debrid-account.ts";
import { accountDto, templateDto } from "./dto.ts";

export function accountRoutes(sc: ServerCtx) {
  const r = new Hono<HonoEnv>();

  r.get("/", async (c) => {
    const rows = await sc.repo(c.env).listAccounts();
    return c.json(rows.map((a) => accountDto(a, a.addonCount)));
  });

  r.post("/", async (c) => {
    const body = await parseBody(c, createAccountSchema);
    if (!body.ok) return body.res;
    const { name, provider, apiKey, maxAddons } = body.data;
    let rec: AccountRecord;
    try {
      rec = await sealNewAccount(
        { name, provider, apiKey, maxAddons: initialMaxAddons(provider, maxAddons) },
        c.env.ENCRYPTION_KEY,
        isoNow(sc),
      );
    } catch (err) {
      if (err instanceof EncryptionKeyError) return apiError(c, 500, err.message);
      throw err;
    }
    await sc.repo(c.env).insertAccount(rec);
    return c.json(accountDto(rec, 0), 201);
  });

  r.patch("/:id", async (c) => {
    const repo = sc.repo(c.env);
    const cur = await repo.getAccount(c.req.param("id"));
    if (!cur) return apiError(c, 404, "account not found");
    const body = await parseBody(c, updateAccountSchema);
    if (!body.ok) return body.res;
    const patch = body.data;
    if (
      cur.provider === "realdebrid" &&
      patch.maxAddons !== undefined &&
      patch.maxAddons !== REALDEBRID_MAX_ADDONS
    ) {
      return apiError(c, 400, REALDEBRID_MAX_ADDONS_MESSAGE);
    }
    const next: AccountRecord = { ...cur };
    if (patch.name !== undefined) next.name = patch.name;
    if (patch.maxAddons !== undefined) next.maxAddons = patch.maxAddons;
    if (patch.apiKey !== undefined) {
      try {
        next.apiKeyEnc = await encryptSecret(patch.apiKey, c.env.ENCRYPTION_KEY);
      } catch (err) {
        if (err instanceof EncryptionKeyError) return apiError(c, 500, err.message);
        throw err;
      }
      next.keyHint = patch.apiKey.slice(-4);
    }
    // the repo only applies the write while addonCount <= maxAddons (one statement)
    if (!(await repo.updateAccount(next))) {
      const used = await repo.countAddonsUsingAccount(cur.id);
      if (!(await repo.getAccount(cur.id))) return apiError(c, 404, "account not found");
      return apiError(
        c,
        409,
        `${cur.name} is used by ${used} addons; move or remove some before lowering its limit to ${next.maxAddons}.`,
      );
    }
    return c.json(accountDto(next, await repo.countAddonsUsingAccount(cur.id)));
  });

  r.delete("/:id", async (c) => {
    const repo = sc.repo(c.env);
    const id = c.req.param("id");
    if (!(await repo.getAccount(id))) return apiError(c, 404, "account not found");
    const used = await repo.countAddonsUsingAccount(id);
    if (used > 0) {
      return apiError(c, 409, `account is used by ${used} addon${used === 1 ? "" : "s"}`);
    }
    await repo.deleteAccount(id);
    return c.json({ ok: true as const });
  });

  r.post("/:id/test", async (c) => {
    const opened = await openAccount(c.env, sc.repo(c.env), c.req.param("id"));
    if (!opened.ok) {
      if (opened.message === "debrid account not found")
        return apiError(c, 404, "account not found");
      const res: AccountTestResult = { ok: false, detail: opened.message };
      return c.json(res);
    }
    const { account } = opened;
    let res: AccountTestResult;
    try {
      const provider = sc.deps.integrations.createDebridProvider(account.provider, account.apiKey, {
        selectFile: (files, target) => sc.deps.engine.selectFile(files, target),
      });
      const t = await provider.test();
      res = { ok: t.ok, detail: redact(t.detail, c.env, [account.apiKey]) };
    } catch (err) {
      res = { ok: false, detail: redact(errorMessage(err), c.env, [account.apiKey]) };
    }
    return c.json(res);
  });

  return r;
}

export function templateRoutes(sc: ServerCtx) {
  const r = new Hono<HonoEnv>();
  const isBuiltin = (id: string) =>
    id.startsWith("preset:") || sc.deps.builtinTemplates.some((t) => t.id === id);

  r.get("/", async (c) => {
    const own = await sc.repo(c.env).listTemplates();
    const list: Template[] = [
      ...sc.deps.builtinTemplates.map((t) => ({ ...t, builtin: true })),
      ...own.map(templateDto),
    ];
    return c.json(list);
  });

  r.post("/", async (c) => {
    const body = await parseBody(c, templateInputSchema);
    if (!body.ok) return body.res;
    const now = isoNow(sc);
    const rec = { id: newId(), ...body.data, createdAt: now, updatedAt: now };
    await sc.repo(c.env).insertTemplate(rec);
    return c.json(templateDto(rec), 201);
  });

  r.put("/:id", async (c) => {
    const id = c.req.param("id");
    if (isBuiltin(id)) return apiError(c, 403, "built-in templates cannot be changed");
    const body = await parseBody(c, templateInputSchema);
    if (!body.ok) return body.res;
    const repo = sc.repo(c.env);
    const cur = await repo.getTemplate(id);
    if (!cur) return apiError(c, 404, "template not found");
    const rec = { ...cur, ...body.data, updatedAt: isoNow(sc) };
    await repo.updateTemplate(rec);
    return c.json(templateDto(rec));
  });

  r.delete("/:id", async (c) => {
    const id = c.req.param("id");
    if (isBuiltin(id)) return apiError(c, 403, "built-in templates cannot be deleted");
    if (!(await sc.repo(c.env).deleteTemplate(id))) return apiError(c, 404, "template not found");
    return c.json({ ok: true as const });
  });

  return r;
}
