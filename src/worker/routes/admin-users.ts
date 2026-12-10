/**
 * Users (admins only) and the current user:
 *   GET    /api/me                      -> Me
 *   PATCH  /api/me      UpdateMeInput   -> Me      (your own nickname)
 *   GET    /api/users                   -> User[]
 *   POST   /api/users   CreateUserInput -> User    (409 email taken)
 *   PATCH  /api/users/:id UpdateUserInput -> User  (409 last admin / yourself; 400 bad grant)
 *   DELETE /api/users/:id               -> { ok }  (cascade; 409 yourself / last admin /
 *                                                   their accounts carry others' addons)
 */
import { Hono } from "hono";
import { createUserSchema, updateMeSchema, updateUserSchema, type User } from "@shared/api.ts";
import { meDto, requireAdmin } from "../auth/users.ts";
import type { Repo } from "../db/repo.ts";
import type { DeleteUserResult, UserCounts, UserRecord } from "../db/user-store.ts";
import { newId } from "../lib/crypto.ts";
import { errorMessage, type HonoEnv } from "../lib/env.ts";
import { copyDefaultTemplate } from "./admin-templates.ts";
import { apiError, isoNow, parseBody, type ServerCtx } from "./context.ts";

const NO_COUNTS: UserCounts = { addons: 0, templates: 0, accounts: 0 };
/** the database refusing to lose its last enabled admin (migration 0016 triggers) */
const LAST_ADMIN = /last admin/;
const LAST_ADMIN_MESSAGE = "this is the last enabled admin";

function userDto(u: UserRecord, grants: string[], counts: UserCounts): User {
  return {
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

export function userRoutes(sc: ServerCtx) {
  const r = new Hono<HonoEnv>();
  r.use("*", requireAdmin);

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
    return c.json(userDto(rec, [], { ...NO_COUNTS, templates: copy ? 1 : 0 }), 201);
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
    const losesAdmin =
      cur.role === "admin" && !cur.disabled && (next.role !== "admin" || next.disabled);
    if (losesAdmin && id === c.get("user").id) {
      return apiError(c, 409, "you cannot demote or disable yourself; ask another admin");
    }
    if (losesAdmin && (await repo.countActiveAdmins()) <= 1) {
      return apiError(c, 409, LAST_ADMIN_MESSAGE);
    }
    if (patch.grants !== undefined) {
      const bad = await badGrants(repo, id, patch.grants);
      if (bad) return apiError(c, 400, bad);
    }
    try {
      await repo.updateUser(next);
    } catch (err) {
      // two admins stepping each other down at once: the database keeps the last one
      if (LAST_ADMIN.test(errorMessage(err))) return apiError(c, 409, LAST_ADMIN_MESSAGE);
      throw err;
    }
    if (patch.grants !== undefined) await repo.setGrants(id, patch.grants, next.updatedAt);
    const out = await oneUser(repo, id);
    return out ? c.json(out) : apiError(c, 404, "user not found");
  });

  r.delete("/:id", async (c) => {
    const repo = sc.repo(c.env);
    const id = c.req.param("id");
    const cur = await repo.getUser(id);
    if (!cur) return apiError(c, 404, "user not found");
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
    if (res.ok) return c.json({ ok: true as const });
    if (res.reason === "not-found") return apiError(c, 404, "user not found");
    return apiError(
      c,
      409,
      `other people's addons use this user's debrid accounts (${res.accountIds.join(", ")}); move them first`,
    );
  });

  return r;
}
