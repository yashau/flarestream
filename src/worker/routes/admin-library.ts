/**
 * Admin API: debrid accounts. Users see and change only their own; admins every user's
 * (`?owner=` filters). Accounts granted to a user are listed by GET /usable only, without
 * anything secret. Templates are in admin-templates.ts.
 */
import { Hono } from "hono";
import {
  createAccountSchema,
  REALDEBRID_MAX_ADDONS,
  REALDEBRID_MAX_ADDONS_MESSAGE,
  updateAccountSchema,
  type AccountTestResult,
} from "@shared/api.ts";
import { isAdmin, ownerFilter, ownerForCreate } from "../auth/users.ts";
import type { AccountRecord } from "../db/repo.ts";
import { EncryptionKeyError, encryptSecret } from "../lib/crypto.ts";
import { errorMessage, redact, type HonoEnv } from "../lib/env.ts";
import { initialMaxAddons, sealNewAccount } from "./account-capacity.ts";
import { apiError, isoNow, parseBody, type ServerCtx } from "./context.ts";
import { openAccount } from "./debrid-account.ts";
import { accountDto } from "./dto.ts";
import { loadOwnership, ownerRef, usableAccounts, visibleAccount } from "./ownership.ts";
import { guardRootAccount } from "./root-accounts.ts";

export { templateRoutes } from "./admin-templates.ts";

export function accountRoutes(sc: ServerCtx) {
  const r = new Hono<HonoEnv>();

  r.get("/", async (c) => {
    const filter = ownerFilter(c);
    if (!filter.ok) return apiError(c, 403, "you can only list your own accounts");
    const o = await loadOwnership(sc.repo(c.env));
    const admin = isAdmin(c);
    const rows = o.accounts.filter((a) => !filter.owner || a.ownerUserId === filter.owner);
    return c.json(
      rows.map((a) =>
        accountDto(a, a.addonCount, {
          owner: ownerRef(o, a.ownerUserId),
          grantedTo: admin ? (o.grantedTo.get(a.id) ?? []) : [],
        }),
      ),
    );
  });

  // the accounts an addon of a user can be put on (own + granted), nothing secret
  r.get("/usable", async (c) => {
    const me = c.get("user").id;
    const userId = c.req.query("userId")?.trim() || me;
    if (userId !== me && !isAdmin(c)) return apiError(c, 403, "admins only");
    const o = await loadOwnership(sc.repo(c.env));
    if (!o.users.has(userId)) return apiError(c, 404, "user not found");
    return c.json(usableAccounts(o, userId));
  });

  r.post("/", async (c) => {
    const body = await parseBody(c, createAccountSchema);
    if (!body.ok) return body.res;
    const { name, provider, apiKey, maxAddons } = body.data;
    const repo = sc.repo(c.env);
    const owner = await ownerForCreate(c, repo, body.data.ownerUserId);
    if (!owner.ok) return apiError(c, owner.status, owner.error);
    const forRoot = guardRootAccount(c, owner, "add");
    if (forRoot) return forRoot;
    let rec: AccountRecord;
    try {
      rec = await sealNewAccount(
        {
          name,
          provider,
          apiKey,
          maxAddons: initialMaxAddons(provider, maxAddons),
          ownerUserId: owner.ownerUserId,
        },
        c.env.ENCRYPTION_KEY,
        isoNow(sc),
      );
    } catch (err) {
      if (err instanceof EncryptionKeyError) return apiError(c, 500, err.message);
      throw err;
    }
    await repo.insertAccount(rec);
    const o = await loadOwnership(repo);
    return c.json(accountDto(rec, 0, { owner: ownerRef(o, rec.ownerUserId) }), 201);
  });

  r.patch("/:id", async (c) => {
    const repo = sc.repo(c.env);
    const cur = await visibleAccount(c, repo, c.req.param("id"));
    if (!cur) return apiError(c, 404, "account not found");
    const locked = guardRootAccount(c, cur, "edit");
    if (locked) return locked;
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
    const o = await loadOwnership(repo);
    return c.json(
      accountDto(next, await repo.countAddonsUsingAccount(cur.id), {
        owner: ownerRef(o, next.ownerUserId),
        grantedTo: isAdmin(c) ? (o.grantedTo.get(next.id) ?? []) : [],
      }),
    );
  });

  r.delete("/:id", async (c) => {
    const repo = sc.repo(c.env);
    const id = c.req.param("id");
    const cur = await visibleAccount(c, repo, id);
    if (!cur) return apiError(c, 404, "account not found");
    const locked = guardRootAccount(c, cur, "delete");
    if (locked) return locked;
    const used = await repo.countAddonsUsingAccount(id);
    if (used > 0) {
      return apiError(c, 409, `account is used by ${used} addon${used === 1 ? "" : "s"}`);
    }
    await repo.deleteAccount(id);
    return c.json({ ok: true as const });
  });

  r.post("/:id/test", async (c) => {
    const repo = sc.repo(c.env);
    const cur = await visibleAccount(c, repo, c.req.param("id"));
    if (!cur) return apiError(c, 404, "account not found");
    const locked = guardRootAccount(c, cur, "test");
    if (locked) return locked;
    const opened = await openAccount(c.env, repo, c.req.param("id"));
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
