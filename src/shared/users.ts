/**
 * Users contract (/api/me, /api/users, ownership fields on addons/templates/accounts).
 *
 * Who gets in: Cloudflare Access proves an email; the users table is the guest list. A signed-in
 * email with no enabled user row gets 403 `{ error: NO_ACCESS_ERROR, code: NO_ACCESS_CODE }` on
 * every /api route, GET /api/me included, so the UI can show a "no access" page (with the email
 * it was signed in as, `email` in the body). Access service tokens act as an admin.
 *
 * Roles:
 * - "user": sees and edits only their own addons, templates and debrid accounts; may also
 *   use (never see) the admin accounts granted to them (GET /api/accounts/usable).
 * - "admin": everything, every user's rows (each carries `owner`), filter lists with
 *   `?owner=<userId>`, plus the admin-only areas (users, sources, instance, diagnostics,
 *   warm-up, library clean-up).
 */
import { z } from "zod";
import type { DebridProviderId } from "./api.ts";

export const USER_ROLES = ["admin", "user"] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** ApiError.error and ApiError.code of the 403 for an unknown or disabled email */
export const NO_ACCESS_ERROR = "no access";
export const NO_ACCESS_CODE = "no_access";
/** ApiError.code of the 403 for a signed-in user on an admin-only route */
export const ADMIN_ONLY_CODE = "admin_only";

/**
 * How the current request was authenticated:
 * "user" a person's Access sign-in (email), "service" an Access service token (acts as the
 * oldest enabled admin), "dev" local development without Access (same).
 */
export type AuthVia = "user" | "service" | "dev";

/** GET /api/me */
export interface Me {
  /** the user rows this request acts as (for service/dev: the oldest enabled admin) */
  id: string;
  /** the signed-in email (service/dev: the acting admin's, possibly null) */
  email: string | null;
  /** see User.nickname */
  nickname: string;
  role: UserRole;
  via: AuthVia;
}

/** Who owns an addon, template or debrid account (on every such DTO). */
export interface OwnerRef {
  id: string;
  /** null only for the not-yet-claimed bootstrap admin */
  email: string | null;
  /** see User.nickname; show userLabel(owner) */
  nickname: string;
}

/** What the UI shows for a person: the nickname, else the email, else the user id. */
export function userLabel(u: { id: string; email: string | null; nickname: string }): string {
  return u.nickname.trim() || u.email || u.id;
}

/** GET /api/users (admin) */
export interface User {
  id: string;
  /** lowercase; null only for the not-yet-claimed bootstrap admin (id "bootstrap") */
  email: string | null;
  /**
   * The alias shown everywhere for this person (may be ""; then show the email, userLabel).
   * Set by admins (POST / PATCH /api/users) and by the user (PATCH /api/me).
   */
  nickname: string;
  role: UserRole;
  /** a disabled user cannot sign in, and their addons stop streaming */
  disabled: boolean;
  createdAt: string;
  updatedAt: string;
  /** ids of the admin-owned debrid accounts this user may use (see UserGrantsInput) */
  grants: string[];
  /** rows this user owns */
  counts: { addons: number; templates: number; accounts: number };
}

const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const NICKNAME_MAX = 60;
const nicknameSchema = z.string().trim().max(NICKNAME_MAX);

/**
 * POST /api/users -> User (201). 409 when the email already has a user. The new user gets a
 * copy of the default template (an admin's template with isDefault, else the oldest admin
 * template), so they can create an addon at once.
 */
export const createUserSchema = z.object({
  email: emailSchema,
  nickname: nicknameSchema.default(""),
  role: z.enum(USER_ROLES).default("user"),
});
export type CreateUserInput = z.input<typeof createUserSchema>;

/** most grants one user can hold */
export const MAX_GRANTS = 100;

/**
 * PATCH /api/users/:id. `grants` replaces the whole set: every id must be a debrid account
 * owned by an admin other than this user (400 otherwise). Revoking a grant does not edit
 * addons: an addon on an account its owner may no longer use stops streaming (its Addon has
 * accountUsable false) until it is moved to another account. 409 for demoting or disabling the
 * last enabled admin, or for demoting / disabling yourself.
 */
export const updateUserSchema = z
  .object({
    nickname: nicknameSchema,
    role: z.enum(USER_ROLES),
    disabled: z.boolean(),
    grants: z.array(z.string().min(1).max(100)).max(MAX_GRANTS),
  })
  .partial();
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

/** PATCH /api/me -> Me: what a person may change about themselves */
export const updateMeSchema = z.object({ nickname: nicknameSchema });
export type UpdateMeInput = z.infer<typeof updateMeSchema>;

/**
 * GET /api/accounts/usable[?userId=] — the accounts an addon of that user (default: you; only
 * admins may ask for another user) can be put on: their own and those granted to them. Never
 * a key or a key hint.
 */
export interface UsableAccount {
  id: string;
  name: string;
  provider: DebridProviderId;
  /** "own": the user's account; "granted": an admin's account they may use */
  access: "own" | "granted";
  /** addonCount >= maxAddons: a new addon cannot go on it */
  full: boolean;
}
