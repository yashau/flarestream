/**
 * Users and debrid-account grants (tables users / user_debrid_grants, migration 0016), and the
 * cascade that removes a user with everything they own.
 */
import type { UserRole } from "@shared/api.ts";
import type { SqlDatabase } from "./d1-repo.ts";

/** id of the admin row migration 0016 creates; owns every row that existed before it */
export const BOOTSTRAP_USER_ID = "bootstrap";

export interface UserRecord {
  id: string;
  /** lowercase; null only for the unclaimed bootstrap admin */
  email: string | null;
  nickname: string;
  role: UserRole;
  disabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserCounts {
  addons: number;
  templates: number;
  accounts: number;
}

export interface Grant {
  userId: string;
  accountId: string;
}

/**
 * How the bootstrap row may be claimed:
 * "configured" — by the configured BOOTSTRAP_ADMIN_EMAIL (the caller checked the email);
 * "first-sign-in" — by any email, but only while no admin has an email yet.
 */
export type ClaimMode = "configured" | "first-sign-in";

export type DeleteUserResult =
  | { ok: true }
  | { ok: false; reason: "not-found" }
  /** some of the user's accounts carry other users' addons (via grants) */
  | { ok: false; reason: "accounts-in-use"; accountIds: string[] };

export interface UserStore {
  /** oldest first */
  listUsers(): Promise<(UserRecord & { counts: UserCounts })[]>;
  getUser(id: string): Promise<UserRecord | null>;
  /** case-insensitive */
  getUserByEmail(email: string): Promise<UserRecord | null>;
  /** throws on a duplicate id or email */
  insertUser(rec: UserRecord): Promise<void>;
  /**
   * Writes nickname, role and disabled. Throws when it would leave no enabled admin (the
   * database refuses). False when the user does not exist.
   */
  updateUser(rec: UserRecord): Promise<boolean>;
  /** sets the bootstrap row's email when it is still unclaimed (see ClaimMode); true if it did */
  claimBootstrap(email: string, now: string, mode: ClaimMode): Promise<boolean>;
  /** enabled admins */
  countActiveAdmins(): Promise<number>;
  listGrants(): Promise<Grant[]>;
  /** replaces the user's grants with `accountIds` (one transaction) */
  setGrants(userId: string, accountIds: string[], now: string): Promise<void>;
  /**
   * Deletes the user and everything they own, in one transaction: their addons (with events
   * and pack pins: install links stop working), templates, debrid accounts (with library
   * records and clean-up settings) and grants, both theirs and those of their accounts.
   */
  deleteUserCascade(id: string): Promise<DeleteUserResult>;
}

interface UserRow {
  id: string;
  email: string | null;
  nickname: string;
  role: UserRole;
  disabled: number;
  created_at: string;
  updated_at: string;
}

const toUser = (r: UserRow): UserRecord => ({
  id: r.id,
  email: r.email,
  nickname: r.nickname,
  role: r.role,
  disabled: r.disabled !== 0,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const USER_COLS = "id, email, nickname, role, disabled, created_at, updated_at";

/** the statements of deleteUserCascade, in order; ?1 = user id */
const OWNED_ADDONS = "SELECT id FROM addons WHERE owner_user_id = ?1";
const OWNED_ACCOUNTS = "SELECT id FROM debrid_accounts WHERE owner_user_id = ?1";
export const DELETE_USER_SQL = [
  `DELETE FROM events WHERE addon_id IN (${OWNED_ADDONS})`,
  `DELETE FROM pack_pins WHERE addon_id IN (${OWNED_ADDONS})`,
  `DELETE FROM addon_devices WHERE addon_id IN (${OWNED_ADDONS})`,
  "DELETE FROM addons WHERE owner_user_id = ?1",
  "DELETE FROM templates WHERE owner_user_id = ?1",
  `DELETE FROM library_added WHERE account_id IN (${OWNED_ACCOUNTS})`,
  `DELETE FROM library_cleanup WHERE account_id IN (${OWNED_ACCOUNTS})`,
  `DELETE FROM user_debrid_grants WHERE user_id = ?1 OR account_id IN (${OWNED_ACCOUNTS})`,
  "DELETE FROM debrid_accounts WHERE owner_user_id = ?1",
  "DELETE FROM users WHERE id = ?1",
];

export class D1UserStore implements UserStore {
  readonly #db: SqlDatabase;
  constructor(db: SqlDatabase) {
    this.#db = db;
  }

  async listUsers() {
    const { results } = await this.#db
      .prepare(
        `SELECT ${USER_COLS},
           (SELECT COUNT(*) FROM addons WHERE owner_user_id = users.id) AS addons,
           (SELECT COUNT(*) FROM templates WHERE owner_user_id = users.id) AS templates,
           (SELECT COUNT(*) FROM debrid_accounts WHERE owner_user_id = users.id) AS accounts
         FROM users ORDER BY created_at, id`,
      )
      .all<UserRow & UserCounts>();
    return results.map((r) => ({
      ...toUser(r),
      counts: { addons: r.addons, templates: r.templates, accounts: r.accounts },
    }));
  }

  async getUser(id: string) {
    const r = await this.#db
      .prepare(`SELECT ${USER_COLS} FROM users WHERE id = ?1`)
      .bind(id)
      .first<UserRow>();
    return r ? toUser(r) : null;
  }

  async getUserByEmail(email: string) {
    const r = await this.#db
      .prepare(`SELECT ${USER_COLS} FROM users WHERE email = ?1 COLLATE NOCASE`)
      .bind(email.trim())
      .first<UserRow>();
    return r ? toUser(r) : null;
  }

  async insertUser(u: UserRecord) {
    await this.#db
      .prepare(`INSERT INTO users (${USER_COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`)
      .bind(
        u.id,
        u.email?.trim().toLowerCase() ?? null,
        u.nickname,
        u.role,
        u.disabled ? 1 : 0,
        u.createdAt,
        u.updatedAt,
      )
      .run();
  }

  async updateUser(u: UserRecord) {
    const res = await this.#db
      .prepare(
        "UPDATE users SET nickname = ?2, role = ?3, disabled = ?4, updated_at = ?5 WHERE id = ?1",
      )
      .bind(u.id, u.nickname, u.role, u.disabled ? 1 : 0, u.updatedAt)
      .run();
    return res.meta.changes > 0;
  }

  async claimBootstrap(email: string, now: string, mode: ClaimMode) {
    // one statement: two first sign-ins at once cannot both claim it
    const noHumanAdmin =
      mode === "first-sign-in"
        ? "AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin' AND email IS NOT NULL)"
        : "";
    const res = await this.#db
      .prepare(
        `UPDATE users SET email = ?2, updated_at = ?3
         WHERE id = ?1 AND email IS NULL AND role = 'admin' AND disabled = 0 ${noHumanAdmin}`,
      )
      .bind(BOOTSTRAP_USER_ID, email.trim().toLowerCase(), now)
      .run();
    return res.meta.changes > 0;
  }

  async countActiveAdmins() {
    const r = await this.#db
      .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0")
      .first<{ n: number }>();
    return r?.n ?? 0;
  }

  async listGrants() {
    const { results } = await this.#db
      .prepare("SELECT user_id, account_id FROM user_debrid_grants ORDER BY created_at, account_id")
      .all<{ user_id: string; account_id: string }>();
    return results.map((r) => ({ userId: r.user_id, accountId: r.account_id }));
  }

  async setGrants(userId: string, accountIds: string[], now: string) {
    await this.#db.batch([
      this.#db.prepare("DELETE FROM user_debrid_grants WHERE user_id = ?1").bind(userId),
      ...[...new Set(accountIds)].map((accountId) =>
        this.#db
          .prepare(
            "INSERT INTO user_debrid_grants (user_id, account_id, created_at) VALUES (?1, ?2, ?3)",
          )
          .bind(userId, accountId, now),
      ),
    ]);
  }

  async deleteUserCascade(id: string): Promise<DeleteUserResult> {
    if (!(await this.getUser(id))) return { ok: false, reason: "not-found" };
    const { results } = await this.#db
      .prepare(
        `SELECT DISTINCT d.debrid_account_id AS id FROM addons d
         JOIN debrid_accounts a ON a.id = d.debrid_account_id
         WHERE a.owner_user_id = ?1 AND d.owner_user_id <> ?1 ORDER BY 1`,
      )
      .bind(id)
      .all<{ id: string }>();
    if (results.length > 0) {
      return { ok: false, reason: "accounts-in-use", accountIds: results.map((r) => r.id) };
    }
    await this.#db.batch(DELETE_USER_SQL.map((sql) => this.#db.prepare(sql).bind(id)));
    return { ok: true };
  }
}
