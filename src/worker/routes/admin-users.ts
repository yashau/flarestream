/**
 * Users (admins only) and the current user:
 *   GET    /api/me                      -> Me
 *   PATCH  /api/me      UpdateMeInput   -> Me      (your own nickname)
 *   GET    /api/users                   -> User[]
 *   POST   /api/users   CreateUserInput -> User    (409 email taken)
 *   PATCH  /api/users/:id UpdateUserInput -> User  (409 last admin / yourself; 400 bad grant)
 *   DELETE /api/users/:id               -> { ok }  (cascade; 409 yourself / last admin /
 *                                                   their accounts carry others' addons)
 *   GET    /api/users/access-sync       -> AccessSyncStatus
 *   POST   /api/users/access-sync       -> AccessSyncStatus (syncs the Access policy first)
 * POST, PATCH and DELETE also carry `accessSync` (WithAccessSync): the Access policy is synced
 * before answering when the change affects who may sign in (auth/access-sync.ts).
 */
import { Hono } from "hono";
import {
  createUserSchema,
  updateMeSchema,
  updateUserSchema,
  ROOT_PROTECTED_CODE,
  type AccessSyncResult,
  type ApiError,
  type User,
  type WithAccessSync,
} from "@shared/api.ts";
import {
  accessSyncStatus,
  syncAccessPolicy,
  type AccessFetch,
  type AccessSyncOptions,
} from "../auth/access-sync.ts";
import { meDto, requireAdmin } from "../auth/users.ts";
import type { Repo } from "../db/repo.ts";
import {
  BOOTSTRAP_USER_ID,
  type DeleteUserResult,
  type UserCounts,
  type UserRecord,
} from "../db/user-store.ts";
import { newId } from "../lib/crypto.ts";
import { errorMessage, type HonoEnv } from "../lib/env.ts";
import { copyDefaultTemplate } from "./admin-templates.ts";
import { apiError, isoNow, parseBody, type C, type ServerCtx } from "./context.ts";
import { guardRootGrants } from "./root-accounts.ts";

const NO_COUNTS: UserCounts = { addons: 0, templates: 0, accounts: 0 };
/** the database refusing to lose its last enabled admin (migration 0016 triggers) */
const LAST_ADMIN = /last admin/;
const LAST_ADMIN_MESSAGE = "this is the last enabled admin";

/**
 * The root admin (the bootstrap user) can't be deleted, disabled or demoted by anyone, and
 * only the root may change its own nickname: 409 ROOT_PROTECTED_CODE.
 */
function rootProtected(c: C, what: string) {
  const body: ApiError = {
    error: `the root admin cannot be ${what}`,
    code: ROOT_PROTECTED_CODE,
  };
  return c.json(body, 409);
}

/** What a PATCH would change on the root admin that is not allowed, or null. */
function rootViolation(cur: UserRecord, next: UserRecord, self: boolean): string | null {
  if (next.disabled && !cur.disabled) return "disabled";
  if (next.role !== "admin") return "demoted";
  if (!self && next.nickname !== cur.nickname) return "renamed by another admin";
  return null;
}

function userDto(u: UserRecord, grants: string[], counts: UserCounts): User {
  return {
    root: u.id === BOOTSTRAP_USER_ID,
    id: u.id,
    email: u.email,
    nickname: u.nickname,
    role: u.role,
    disabled: u.disabled,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
    grants,
    counts: { ...counts },
  };
}

async function oneUser(repo: Repo, id: string): Promise<User | null> {
  const [users, grants] = await Promise.all([repo.listUsers(), repo.listGrants()]);
  const u = users.find((x) => x.id === id);
  if (!u) return null;
  const mine = grants.filter((g) => g.userId === id).map((g) => g.accountId);
  return userDto(u, mine, u.counts);
}

/** A grant must name an admin's account (not the user's own); an error message, or null. */
async function badGrants(repo: Repo, userId: string, ids: string[]): Promise<string | null> {
  const [accounts, users] = await Promise.all([repo.listAccounts(), repo.listUsers()]);
  const admins = new Set(users.filter((u) => u.role === "admin").map((u) => u.id));
  for (const id of ids) {
    const acc = accounts.find((a) => a.id === id);
    if (!acc) return `unknown debrid account: ${id}`;
    if (acc.ownerUserId === userId) return `${acc.name} is already this user's own account`;
    if (!admins.has(acc.ownerUserId)) return `${acc.name} is not an admin's account`;
  }
  return null;
}

export function meRoutes(sc: ServerCtx) {
  const r = new Hono<HonoEnv>();

  r.get("/", (c) => c.json(meDto(c.get("user"))));

  r.patch("/", async (c) => {
    const body = await parseBody(c, updateMeSchema);
    if (!body.ok) return body.res;
    const repo = sc.repo(c.env);
    const me = c.get("user");
    const cur = await repo.getUser(me.id);
    if (!cur) return apiError(c, 404, "user not found");
    await repo.updateUser({ ...cur, nickname: body.data.nickname, updatedAt: isoNow(sc) });
    return c.json(meDto({ ...me, nickname: body.data.nickname }));
  });

  return r;
}

/** nothing to sync: the change does not affect who may sign in */
const NO_SYNC: AccessSyncResult = { ok: true, skipped: true };

export function userRoutes(sc: ServerCtx, opts: { fetch?: AccessFetch } = {}) {
  const r = new Hono<HonoEnv>();
  r.use("*", requireAdmin);
  const doFetch: AccessFetch = opts.fetch ?? ((input, init) => fetch(input, init));
  const syncOpts = (): AccessSyncOptions => ({ fetch: doFetch, now: sc.now() });
  const sync = (c: C) => syncAccessPolicy(c.env, sc.repo(c.env), syncOpts());

  r.get("/access-sync", async (c) =>
    c.json(await accessSyncStatus(c.env, sc.repo(c.env), syncOpts())),
  );

  r.post("/access-sync", async (c) => {
    const repo = sc.repo(c.env);
    await syncAccessPolicy(c.env, repo, syncOpts());
    return c.json(await accessSyncStatus(c.env, repo, syncOpts()));
  });

  r.get("/", async (c) => {
    const repo = sc.repo(c.env);
    const [users, grants] = await Promise.all([repo.listUsers(), repo.listGrants()]);
    return c.json(
      users.map((u) =>
        userDto(
          u,
          grants.filter((g) => g.userId === u.id).map((g) => g.accountId),
          u.counts,
        ),
      ),
    );
  });

  r.post("/", async (c) => {
    const body = await parseBody(c, createUserSchema);
    if (!body.ok) return body.res;
    const repo = sc.repo(c.env);
    const { email, nickname, role } = body.data;
    if (await repo.getUserByEmail(email)) return apiError(c, 409, `${email} already has access`);
    const now = isoNow(sc);
    const rec: UserRecord = {
      id: newId(),
      email,
      nickname,
      role,
      disabled: false,
      createdAt: now,
      updatedAt: now,
    };
    await repo.insertUser(rec);
    // a starting template, so the new person can create an addon at once
    const copy = await copyDefaultTemplate(repo, rec.id, now);
    const out: User & WithAccessSync = {
      ...userDto(rec, [], { ...NO_COUNTS, templates: copy ? 1 : 0 }),
      accessSync: await sync(c),
    };
    return c.json(out, 201);
  });

  r.patch("/:id", async (c) => {
    const body = await parseBody(c, updateUserSchema);
    if (!body.ok) return body.res;
    const repo = sc.repo(c.env);
    const id = c.req.param("id");
    const cur = await repo.getUser(id);
    if (!cur) return apiError(c, 404, "user not found");
    const patch = body.data;
    const next: UserRecord = { ...cur, updatedAt: isoNow(sc) };
    if (patch.nickname !== undefined) next.nickname = patch.nickname;
    if (patch.role !== undefined) next.role = patch.role;
    if (patch.disabled !== undefined) next.disabled = patch.disabled;
    if (id === BOOTSTRAP_USER_ID) {
      const violation = rootViolation(cur, next, id === c.get("user").id);
      if (violation) return rootProtected(c, violation);
    }
    const losesAdmin =
      cur.role === "admin" && !cur.disabled && (next.role !== "admin" || next.disabled);
    if (losesAdmin && id === c.get("user").id) {
      return apiError(c, 409, "you cannot demote or disable yourself; ask another admin");
    }
    if (losesAdmin && (await repo.countActiveAdmins()) <= 1) {
      return apiError(c, 409, LAST_ADMIN_MESSAGE);
    }
    if (id === BOOTSTRAP_USER_ID && patch.grants !== undefined) {
      // the root may use every debrid account; nobody can narrow that (owner decision)
      return rootProtected(c, "given or denied grants: it may use every debrid account");
    }
    if (patch.grants !== undefined) {
      const bad = await badGrants(repo, id, patch.grants);
      if (bad) return apiError(c, 400, bad);
      const [accounts, grants] = await Promise.all([repo.listAccounts(), repo.listGrants()]);
      const before = grants.filter((g) => g.userId === id).map((g) => g.accountId);
      const locked = guardRootGrants(c, accounts, before, patch.grants);
      if (locked) return locked;
    }
    try {
      await repo.updateUser(next);
    } catch (err) {
      // two admins stepping each other down at once: the database keeps the last one
      if (LAST_ADMIN.test(errorMessage(err))) return apiError(c, 409, LAST_ADMIN_MESSAGE);
      throw err;
    }
    if (patch.grants !== undefined) await repo.setGrants(id, patch.grants, next.updatedAt);
    const accessSync = next.disabled !== cur.disabled ? await sync(c) : NO_SYNC;
    const user = await oneUser(repo, id);
    if (!user) return apiError(c, 404, "user not found");
    const out: User & WithAccessSync = { ...user, accessSync };
    return c.json(out);
  });

  r.delete("/:id", async (c) => {
    const repo = sc.repo(c.env);
    const id = c.req.param("id");
    const cur = await repo.getUser(id);
    if (!cur) return apiError(c, 404, "user not found");
    if (id === BOOTSTRAP_USER_ID) return rootProtected(c, "deleted");
    if (id === c.get("user").id) return apiError(c, 409, "you cannot delete yourself");
    if (cur.role === "admin" && !cur.disabled && (await repo.countActiveAdmins()) <= 1) {
      return apiError(c, 409, LAST_ADMIN_MESSAGE);
    }
    let res: DeleteUserResult;
    try {
      res = await repo.deleteUserCascade(id);
    } catch (err) {
      if (LAST_ADMIN.test(errorMessage(err))) return apiError(c, 409, LAST_ADMIN_MESSAGE);
      throw err;
    }
    if (res.ok) {
      const out: { ok: true } & WithAccessSync = { ok: true, accessSync: await sync(c) };
      return c.json(out);
    }
    if (res.reason === "not-found") return apiError(c, 404, "user not found");
    return apiError(
      c,
      409,
      `other people's addons use this user's debrid accounts (${res.accountIds.join(", ")}); move them first`,
    );
  });

  return r;
}
