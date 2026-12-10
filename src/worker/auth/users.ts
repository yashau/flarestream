/**
 * The current user of an /api request, and the authorization helpers the routes use.
 *
 * Cloudflare Access may let in any email (e.g. one-time PIN for everyone), so the users table
 * is the guest list: an email without an enabled users row gets the "no access" 403 on every
 * /api route. Service tokens and local development act as the oldest enabled admin.
 *
 * Bootstrap: migration 0016 creates an admin row (id "bootstrap", no email) that owns
 * everything from before. The first permitted sign-in claims it (sets its email):
 * - BOOTSTRAP_ADMIN_EMAIL set: only that email can claim it;
 * - unset: the first person to sign in while no admin has an email yet.
 */
import type { Context, MiddlewareHandler } from "hono";
import {
  ADMIN_ONLY_CODE,
  NO_ACCESS_CODE,
  NO_ACCESS_ERROR,
  type ApiError,
  type AuthVia,
  type Me,
  type UserRole,
} from "@shared/api.ts";
import type { Repo } from "../db/repo.ts";
import type { ClaimMode, UserRecord } from "../db/user-store.ts";
import { errorMessage, type AppEnv, type HonoEnv } from "../lib/env.ts";
import type { AccessIdentity } from "./access.ts";

export interface CurrentUser {
  id: string;
  email: string | null;
  nickname: string;
  role: UserRole;
  via: AuthVia;
}

type C = Context<HonoEnv>;

/** The configured bootstrap email (trimmed, lowercase), or null when unset / empty. */
export function bootstrapEmail(env: AppEnv): string | null {
  return env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase() || null;
}

const fromRecord = (u: UserRecord, via: AuthVia): CurrentUser => ({
  id: u.id,
  email: u.email,
  nickname: u.nickname,
  role: u.role,
  via,
});

/**
 * The user an identity acts as, or null when it has no access. A human email is matched
 * case-insensitively against users.email (claiming the bootstrap row when allowed).
 */
export async function resolveUser(
  repo: Repo,
  identity: AccessIdentity,
  env: AppEnv,
  now: string,
): Promise<CurrentUser | null> {
  if (identity.kind === "none") return null;
  if (identity.kind === "dev" || identity.kind === "service") {
    const admin = (await repo.listUsers()).find((u) => u.role === "admin" && !u.disabled);
    return admin ? fromRecord(admin, identity.kind === "dev" ? "dev" : "service") : null;
  }
  const email = identity.email.trim().toLowerCase();
  let user = await repo.getUserByEmail(email);
  if (!user) {
    const configured = bootstrapEmail(env);
    const mode: ClaimMode | null =
      configured === null ? "first-sign-in" : configured === email ? "configured" : null;
    if (mode && (await repo.claimBootstrap(email, now, mode))) {
      user = await repo.getUserByEmail(email);
    }
  }
  return user && !user.disabled ? fromRecord(user, "user") : null;
}

const MISSING_USERS = /no such table: users/;

/** Hono middleware after accessAuth: sets `user`, or answers the "no access" 403. */
export function currentUser(repo: (env: AppEnv) => Repo, now: () => number) {
  const mw: MiddlewareHandler<HonoEnv> = async (c, next) => {
    const identity = c.get("identity");
    let user: CurrentUser | null;
    try {
      user = await resolveUser(repo(c.env), identity, c.env, new Date(now()).toISOString());
    } catch (err) {
      if (!MISSING_USERS.test(errorMessage(err))) throw err;
      const body: ApiError = {
        error: "the database is missing migration 0016 (users): apply the D1 migrations",
      };
      return c.json(body, 500);
    }
    if (!user) {
      const body: ApiError = { error: NO_ACCESS_ERROR, code: NO_ACCESS_CODE };
      if (identity.kind === "human") body.email = identity.email;
      return c.json(body, 403);
    }
    c.set("user", user);
    await next();
  };
  return mw;
}

export const isAdmin = (c: C) => c.get("user").role === "admin";

/** 403 for every signed-in user who is not an admin. */
export const requireAdmin: MiddlewareHandler<HonoEnv> = async (c, next) => {
  if (!isAdmin(c)) {
    const body: ApiError = { error: "admins only", code: ADMIN_ONLY_CODE };
    return c.json(body, 403);
  }
  await next();
};

/** May the current user see / change a row owned by `ownerUserId`? */
export const canAccess = (c: C, ownerUserId: string) =>
  isAdmin(c) || c.get("user").id === ownerUserId;

/**
 * The `?owner=` filter of a list: admins may name anyone (undefined = everyone); a user sees
 * only their own rows, and naming someone else is a 403.
 */
export function ownerFilter(c: C): { ok: true; owner: string | undefined } | { ok: false } {
  const q = c.req.query("owner")?.trim() || undefined;
  if (isAdmin(c)) return { ok: true, owner: q };
  const me = c.get("user").id;
  return q === undefined || q === me ? { ok: true, owner: me } : { ok: false };
}

/**
 * The owner of a row being created: the caller, or (admins only) the user named by
 * `requested`. Errors carry the status and message to answer with.
 */
export async function ownerForCreate(
  c: C,
  repo: Repo,
  requested: string | undefined,
): Promise<{ ok: true; ownerUserId: string } | { ok: false; status: 400 | 403; error: string }> {
  const me = c.get("user").id;
  if (requested === undefined || requested === me) return { ok: true, ownerUserId: me };
  if (!isAdmin(c)) {
    return { ok: false, status: 403, error: "only admins can create rows for someone else" };
  }
  if (!(await repo.getUser(requested))) return { ok: false, status: 400, error: "unknown user" };
  return { ok: true, ownerUserId: requested };
}

export function meDto(u: CurrentUser): Me {
  return { id: u.id, email: u.email, nickname: u.nickname, role: u.role, via: u.via };
}
