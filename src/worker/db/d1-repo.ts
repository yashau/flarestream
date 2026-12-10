/**
 * D1 implementation of Repo. Prepared statements + bind only (no string-built SQL with values).
 */
import type {
  AddonSummaryStats,
  DailyStat,
  DebridProviderId,
  EventKind,
  PlayEvent,
} from "@shared/api.ts";
import type { SourceLastTest } from "@shared/sources.ts";
import {
  parseFilters,
  type AccountRecord,
  type AddonRecord,
  type EventInput,
  type FailedHashRecord,
  type Repo,
  type TemplateRecord,
} from "./repo.ts";
import { D1LearnedStore, type LearnedEntry, type LearnedQuery } from "./learned-store.ts";
import {
  D1LibraryStore,
  type LibraryAddRecord,
  type LibraryCleanupSetting,
} from "./library-store.ts";
import { D1DeviceStore, type DeviceSighting } from "./device-store.ts";
import { D1PackPinStore } from "./pack-pin-store.ts";
import { D1SourceStore, type SourceRecord } from "./source-store.ts";
import { BOOTSTRAP_USER_ID, D1UserStore, type ClaimMode, type UserRecord } from "./user-store.ts";

/** The subset of D1Database we use (lets tests run the same SQL on another SQLite). */
export interface SqlStatement {
  bind(...values: unknown[]): SqlStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface SqlDatabase {
  prepare(query: string): SqlStatement;
  /**
   * runs the statements in one transaction: all apply, or none (D1 batch semantics); a
   * reading statement's rows come back in `results`, as D1 returns them
   */
  batch(statements: SqlStatement[]): Promise<{ meta: { changes: number }; results?: unknown[] }[]>;
}

interface AccountRow {
  id: string;
  name: string;
  provider: DebridProviderId;
  api_key_enc: string;
  key_hint: string;
  created_at: string;
  max_addons: number;
  owner_user_id: string;
}

interface TemplateRow {
  id: string;
  name: string;
  description: string;
  filters: string;
  created_at: string;
  updated_at: string;
  owner_user_id: string;
  is_default: number;
}

interface AddonRow {
  id: string;
  token: string;
  name: string;
  recipient: string;
  note: string;
  enabled: number;
  debrid_account_id: string;
  template_id: string | null;
  filters: string;
  created_at: string;
  updated_at: string;
  last_seen_at: string | null;
  /** absent only in getAddonByToken's read before migration 0016 */
  owner_user_id?: string;
  /** getAddonByToken only */
  sources_stamp?: string | null;
}

interface SummaryRow {
  addon_id: string;
  installs: number | null;
  searches: number | null;
  plays: number | null;
  errors: number | null;
}

interface DailyRow {
  date: string;
  searches: number | null;
  plays: number | null;
  errors: number | null;
}

interface PlayRow {
  at: string;
  media_type: string | null;
  imdb_id: string | null;
  title: string | null;
  season: number | null;
  episode: number | null;
  detail: string | null;
}

const toAccount = (r: AccountRow): AccountRecord => ({
  id: r.id,
  name: r.name,
  provider: r.provider,
  apiKeyEnc: r.api_key_enc,
  keyHint: r.key_hint,
  createdAt: r.created_at,
  maxAddons: r.max_addons,
  ownerUserId: r.owner_user_id,
});

const toTemplate = (r: TemplateRow): TemplateRecord => ({
  id: r.id,
  name: r.name,
  description: r.description,
  filters: parseFilters(r.filters),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  ownerUserId: r.owner_user_id,
  isDefault: r.is_default === 1,
});

const toAddon = (r: AddonRow): AddonRecord => ({
  id: r.id,
  token: r.token,
  name: r.name,
  recipient: r.recipient,
  note: r.note,
  enabled: r.enabled !== 0,
  debridAccountId: r.debrid_account_id,
  templateId: r.template_id,
  filters: parseFilters(r.filters),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  lastSeenAt: r.last_seen_at,
  ownerUserId: r.owner_user_id ?? BOOTSTRAP_USER_ID,
  ...(r.sources_stamp !== undefined ? { sourcesStamp: r.sources_stamp } : {}),
});

/**
 * AddonRecord.sourcesStamp, read in the addon's own query: the sources' count and newest edit,
 * and the revision counter migration 0012's triggers bump on every insert, delete and edit
 * a search sees (so it moves even when updated_at does not).
 */
export const SOURCES_STAMP_SQL =
  "(SELECT COUNT(*) || '|' || COALESCE(MAX(updated_at), '') || '|' || " +
  "(SELECT n FROM sources_revision WHERE id = 1) FROM sources) AS sources_stamp";
/** until migration 0012 is applied (it runs after a deploy): count and newest edit only */
const SOURCES_STAMP_SQL_BEFORE_0012 =
  "(SELECT COUNT(*) || '|' || COALESCE(MAX(updated_at), '') FROM sources) AS sources_stamp";
const missingRevision = (err: unknown) =>
  /no such table: sources_revision/.test(err instanceof Error ? err.message : String(err));

/** the columns before migration 0016 (users) */
const ADDON_COLS_BEFORE_0016 =
  "id, token, name, recipient, note, enabled, debrid_account_id, template_id, filters, created_at, updated_at, last_seen_at";
const ADDON_COLS = `${ADDON_COLS_BEFORE_0016}, owner_user_id`;
/**
 * Until migration 0016 is applied (it runs after a deploy) the stream routes read addons
 * without an owner, as the bootstrap admin's, and use their account unchecked.
 */
const missingUsers = (err: unknown) =>
  /no such (column: owner_user_id|table: users|table: user_debrid_grants)/.test(
    err instanceof Error ? err.message : String(err),
  );

/**
 * True while account `?7` has room for one more addon. Used inside INSERT/UPDATE so the
 * check and the write are one statement: D1 runs each statement atomically against a single
 * SQLite database (writes are serialized), so two concurrent creates cannot both see the
 * last free slot. A missing account compares against NULL, which is never true.
 */
const ACCOUNT_HAS_ROOM = `(SELECT COUNT(*) FROM addons WHERE debrid_account_id = ?7)
  < (SELECT max_addons FROM debrid_accounts WHERE id = ?7)`;

const SUMMARY_SELECT = `SELECT addon_id,
  SUM(kind = 'manifest') AS installs,
  SUM(kind = 'search') AS searches,
  SUM(kind = 'play') AS plays,
  SUM(kind = 'error') AS errors
FROM events WHERE at >= ?1`;

export class D1Repo implements Repo {
  readonly #db: SqlDatabase;
  readonly #sources: D1SourceStore;
  readonly #learned: D1LearnedStore;
  readonly #pins: D1PackPinStore;
  readonly #library: D1LibraryStore;
  readonly #users: D1UserStore;
  readonly #devices: D1DeviceStore;
  constructor(db: SqlDatabase) {
    this.#db = db;
    this.#sources = new D1SourceStore(db);
    this.#learned = new D1LearnedStore(db);
    this.#pins = new D1PackPinStore(db);
    this.#library = new D1LibraryStore(db);
    this.#users = new D1UserStore(db);
    this.#devices = new D1DeviceStore(db);
  }

  listUsers() {
    return this.#users.listUsers();
  }
  getUser(id: string) {
    return this.#users.getUser(id);
  }
  getUserByEmail(email: string) {
    return this.#users.getUserByEmail(email);
  }
  insertUser(rec: UserRecord) {
    return this.#users.insertUser(rec);
  }
  updateUser(rec: UserRecord) {
    return this.#users.updateUser(rec);
  }
  claimBootstrap(email: string, now: string, mode: ClaimMode) {
    return this.#users.claimBootstrap(email, now, mode);
  }
  countActiveAdmins() {
    return this.#users.countActiveAdmins();
  }
  listGrants() {
    return this.#users.listGrants();
  }
  setGrants(userId: string, accountIds: string[], now: string) {
    return this.#users.setGrants(userId, accountIds, now);
  }
  deleteUserCascade(id: string) {
    return this.#users.deleteUserCascade(id);
  }

  recordLibraryAdd(rec: LibraryAddRecord) {
    return this.#library.recordLibraryAdd(rec);
  }
  touchLibraryAdd(accountId: string, hash: string, at: string) {
    return this.#library.touchLibraryAdd(accountId, hash, at);
  }
  listLibraryAdds(accountId: string) {
    return this.#library.listLibraryAdds(accountId);
  }
  forgetLibraryAdds(accountId: string, itemIds: string[]) {
    return this.#library.forgetLibraryAdds(accountId, itemIds);
  }
  getCleanupSetting(accountId: string) {
    return this.#library.getCleanupSetting(accountId);
  }
  setCleanupSetting(accountId: string, s: LibraryCleanupSetting) {
    return this.#library.setCleanupSetting(accountId, s);
  }
  listCleanupAccounts() {
    return this.#library.listCleanupAccounts();
  }

  recordDevice(s: DeviceSighting) {
    return this.#devices.recordDevice(s);
  }
  listDevices(addonId: string) {
    return this.#devices.listDevices(addonId);
  }
  deleteDevicesBefore(before: string) {
    return this.#devices.deleteDevicesBefore(before);
  }

  setPackPin(addonId: string, titleId: string, hash: string | null, at: string) {
    return this.#pins.setPackPin(addonId, titleId, hash, at);
  }
  packPin(addonId: string, titleId: string, since: string) {
    return this.#pins.packPin(addonId, titleId, since);
  }
  deletePackPinsBefore(before: string) {
    return this.#pins.deletePackPinsBefore(before);
  }

  learnHashes(entries: LearnedEntry[], now: string, freshAfter: string) {
    return this.#learned.learnHashes(entries, now, freshAfter);
  }
  markLearnedCached(p: DebridProviderId, hashes: string[], now: string, freshAfter: string) {
    return this.#learned.markLearnedCached(p, hashes, now, freshAfter);
  }
  recordLearnedPlay(infoHash: string, now: string) {
    return this.#learned.recordLearnedPlay(infoHash, now);
  }
  searchLearned(q: LearnedQuery) {
    return this.#learned.searchLearned(q);
  }
  deleteLearnedBefore(before: string) {
    return this.#learned.deleteLearnedBefore(before);
  }

  listSources() {
    return this.#sources.listSources();
  }
  getSource(id: string) {
    return this.#sources.getSource(id);
  }
  insertSource(rec: SourceRecord) {
    return this.#sources.insertSource(rec);
  }
  updateSource(rec: SourceRecord) {
    return this.#sources.updateSource(rec);
  }
  deleteSource(id: string) {
    return this.#sources.deleteSource(id);
  }
  setSourceLastTest(id: string, test: SourceLastTest) {
    return this.#sources.setSourceLastTest(id, test);
  }

  async listAccounts() {
    const { results } = await this.#db
      .prepare(
        `SELECT a.id, a.name, a.provider, a.api_key_enc, a.key_hint, a.created_at, a.max_addons,
           a.owner_user_id,
           (SELECT COUNT(*) FROM addons d WHERE d.debrid_account_id = a.id) AS addon_count
         FROM debrid_accounts a ORDER BY a.created_at, a.id`,
      )
      .all<AccountRow & { addon_count: number }>();
    return results.map((r) => ({ ...toAccount(r), addonCount: r.addon_count }));
  }

  async getAccount(id: string) {
    const r = await this.#db
      .prepare("SELECT * FROM debrid_accounts WHERE id = ?1")
      .bind(id)
      .first<AccountRow>();
    return r ? toAccount(r) : null;
  }

  async getUsableAccount(userId: string, accountId: string): Promise<AccountRecord | null> {
    let r: AccountRow | null;
    try {
      r = await this.#db
        .prepare(
          `SELECT a.* FROM debrid_accounts a
           JOIN users u ON u.id = ?1 AND u.disabled = 0
           WHERE a.id = ?2 AND (a.owner_user_id = ?1 OR ?1 = ?3 OR EXISTS (
             SELECT 1 FROM user_debrid_grants g WHERE g.user_id = ?1 AND g.account_id = ?2))`,
        )
        .bind(userId, accountId, BOOTSTRAP_USER_ID)
        .first<AccountRow>();
    } catch (err) {
      // a deploy ahead of migration 0016 must not fail every stream request
      if (missingUsers(err)) return this.getAccount(accountId);
      throw err;
    }
    return r ? toAccount(r) : null;
  }

  #insertAccountStmt(a: AccountRecord) {
    return this.#db
      .prepare(
        `INSERT INTO debrid_accounts
           (id, name, provider, api_key_enc, key_hint, created_at, max_addons, owner_user_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      )
      .bind(
        a.id,
        a.name,
        a.provider,
        a.apiKeyEnc,
        a.keyHint,
        a.createdAt,
        a.maxAddons,
        a.ownerUserId,
      );
  }

  async insertAccount(a: AccountRecord) {
    await this.#insertAccountStmt(a).run();
  }

  async updateAccount(a: AccountRecord) {
    const res = await this.#db
      .prepare(
        `UPDATE debrid_accounts SET name = ?2, api_key_enc = ?3, key_hint = ?4, max_addons = ?5
         WHERE id = ?1 AND (SELECT COUNT(*) FROM addons WHERE debrid_account_id = ?1) <= ?5`,
      )
      .bind(a.id, a.name, a.apiKeyEnc, a.keyHint, a.maxAddons)
      .run();
    return res.meta.changes > 0;
  }

  async deleteAccount(id: string) {
    const res = await this.#db.prepare("DELETE FROM debrid_accounts WHERE id = ?1").bind(id).run();
    return res.meta.changes > 0;
  }

  async countAddonsUsingAccount(id: string) {
    const r = await this.#db
      .prepare("SELECT COUNT(*) AS n FROM addons WHERE debrid_account_id = ?1")
      .bind(id)
      .first<{ n: number }>();
    return r?.n ?? 0;
  }

  async listTemplates() {
    const { results } = await this.#db
      .prepare("SELECT * FROM templates ORDER BY created_at, id")
      .all<TemplateRow>();
    return results.map(toTemplate);
  }

  async getTemplate(id: string) {
    const r = await this.#db
      .prepare("SELECT * FROM templates WHERE id = ?1")
      .bind(id)
      .first<TemplateRow>();
    return r ? toTemplate(r) : null;
  }

  async insertTemplate(t: TemplateRecord) {
    await this.#db
      .prepare(
        `INSERT INTO templates (id, name, description, filters, created_at, updated_at, owner_user_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(
        t.id,
        t.name,
        t.description,
        JSON.stringify(t.filters),
        t.createdAt,
        t.updatedAt,
        t.ownerUserId,
      )
      .run();
  }

  async setDefaultTemplate(id: string | null) {
    await this.#db
      .prepare("UPDATE templates SET is_default = (id IS ?1) WHERE is_default <> (id IS ?1)")
      .bind(id)
      .run();
  }

  async updateTemplate(t: TemplateRecord) {
    const res = await this.#db
      .prepare(
        "UPDATE templates SET name = ?2, description = ?3, filters = ?4, updated_at = ?5 WHERE id = ?1",
      )
      .bind(t.id, t.name, t.description, JSON.stringify(t.filters), t.updatedAt)
      .run();
    return res.meta.changes > 0;
  }

  async deleteTemplate(id: string) {
    const res = await this.#db.prepare("DELETE FROM templates WHERE id = ?1").bind(id).run();
    return res.meta.changes > 0;
  }

  async listAddons() {
    const { results } = await this.#db
      .prepare(`SELECT ${ADDON_COLS} FROM addons ORDER BY created_at, id`)
      .all<AddonRow>();
    return results.map(toAddon);
  }

  async getAddon(id: string) {
    const r = await this.#db
      .prepare(`SELECT ${ADDON_COLS} FROM addons WHERE id = ?1`)
      .bind(id)
      .first<AddonRow>();
    return r ? toAddon(r) : null;
  }

  async getAddonByToken(token: string) {
    // a deploy ahead of its migrations must not fail every stream request: each missing
    // piece is dropped once, then the read is retried
    let cols = ADDON_COLS;
    let stamp = SOURCES_STAMP_SQL;
    for (;;) {
      try {
        const r = await this.#db
          .prepare(`SELECT ${cols}, ${stamp} FROM addons WHERE token = ?1`)
          .bind(token)
          .first<AddonRow>();
        return r ? toAddon(r) : null;
      } catch (err) {
        if (cols === ADDON_COLS && missingUsers(err)) cols = ADDON_COLS_BEFORE_0016;
        else if (stamp === SOURCES_STAMP_SQL && missingRevision(err)) {
          stamp = SOURCES_STAMP_SQL_BEFORE_0012;
        } else throw err;
      }
    }
  }

  #insertAddonStmt(a: AddonRecord) {
    return this.#db
      .prepare(
        `INSERT INTO addons (${ADDON_COLS})
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13 WHERE ${ACCOUNT_HAS_ROOM}`,
      )
      .bind(
        a.id,
        a.token,
        a.name,
        a.recipient,
        a.note,
        a.enabled ? 1 : 0,
        a.debridAccountId,
        a.templateId,
        JSON.stringify(a.filters),
        a.createdAt,
        a.updatedAt,
        a.lastSeenAt,
        a.ownerUserId,
      );
  }

  async insertAddon(a: AddonRecord) {
    const res = await this.#insertAddonStmt(a).run();
    return res.meta.changes > 0;
  }

  async insertAccountWithAddon(account: AccountRecord, addon: AddonRecord) {
    // One D1 batch = one transaction: if the addon insert throws (e.g. a constraint), the
    // account insert is rolled back too, so no orphan account is left behind.
    const [, added] = await this.#db.batch([
      this.#insertAccountStmt(account),
      this.#insertAddonStmt({ ...addon, debridAccountId: account.id }),
    ]);
    if (!added || added.meta.changes === 0) {
      // only reachable if the new account had no room (maxAddons < 1, which the CHECK forbids)
      await this.deleteAccount(account.id);
      throw new Error("addon was not created for the new account");
    }
  }

  async updateAddon(a: AddonRecord) {
    // moving to another account (?7 differs from the stored one) needs room there
    const res = await this.#db
      .prepare(
        `UPDATE addons SET token = ?2, name = ?3, recipient = ?4, note = ?5, enabled = ?6,
           debrid_account_id = ?7, template_id = ?8, filters = ?9, updated_at = ?10
         WHERE id = ?1 AND (debrid_account_id = ?7 OR ${ACCOUNT_HAS_ROOM})`,
      )
      .bind(
        a.id,
        a.token,
        a.name,
        a.recipient,
        a.note,
        a.enabled ? 1 : 0,
        a.debridAccountId,
        a.templateId,
        JSON.stringify(a.filters),
        a.updatedAt,
      )
      .run();
    return res.meta.changes > 0;
  }

  async deleteAddon(id: string) {
    // events cascade via FK, but delete explicitly so it also holds where FKs are off
    await this.#db.prepare("DELETE FROM events WHERE addon_id = ?1").bind(id).run();
    await this.#pins.deleteAddonPins(id);
    await this.#devices.deleteAddonDevices(id);
    const res = await this.#db.prepare("DELETE FROM addons WHERE id = ?1").bind(id).run();
    return res.meta.changes > 0;
  }

  async touchAddon(id: string, at: string) {
    await this.#db.prepare("UPDATE addons SET last_seen_at = ?2 WHERE id = ?1").bind(id, at).run();
  }

  async insertEvent(e: EventInput) {
    await this.#db
      .prepare(
        `INSERT INTO events (addon_id, kind, at, media_type, imdb_id, title, season, episode, detail)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
      )
      .bind(
        e.addonId,
        e.kind,
        e.at,
        e.mediaType ?? null,
        e.imdbId ?? null,
        e.title ?? null,
        e.season ?? null,
        e.episode ?? null,
        e.detail ?? null,
      )
      .run();
  }

  async summaryStats(since: string, addonId?: string) {
    const stmt =
      addonId === undefined
        ? this.#db.prepare(`${SUMMARY_SELECT} GROUP BY addon_id`).bind(since)
        : this.#db
            .prepare(`${SUMMARY_SELECT} AND addon_id = ?2 GROUP BY addon_id`)
            .bind(since, addonId);
    const { results } = await stmt.all<SummaryRow>();
    const out = new Map<string, AddonSummaryStats>();
    for (const r of results) {
      out.set(r.addon_id, {
        installs: r.installs ?? 0,
        searches: r.searches ?? 0,
        plays: r.plays ?? 0,
        errors: r.errors ?? 0,
      });
    }
    return out;
  }

  async countEvents(addonId: string, kind: EventKind, since: string) {
    const row = await this.#db
      .prepare("SELECT COUNT(*) AS n FROM events WHERE addon_id = ?1 AND kind = ?2 AND at >= ?3")
      .bind(addonId, kind, since)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  async dailyStats(addonId: string, since: string): Promise<DailyStat[]> {
    const { results } = await this.#db
      .prepare(
        `SELECT substr(at, 1, 10) AS date,
           SUM(kind = 'search') AS searches,
           SUM(kind = 'play') AS plays,
           SUM(kind = 'error') AS errors
         FROM events WHERE addon_id = ?1 AND at >= ?2
         GROUP BY date ORDER BY date`,
      )
      .bind(addonId, since)
      .all<DailyRow>();
    return results.map((r) => ({
      date: r.date,
      searches: r.searches ?? 0,
      plays: r.plays ?? 0,
      errors: r.errors ?? 0,
    }));
  }

  async recentPlays(addonId: string, limit: number): Promise<PlayEvent[]> {
    const { results } = await this.#db
      .prepare(
        `SELECT at, media_type, imdb_id, title, season, episode, detail FROM events
         WHERE addon_id = ?1 AND kind = 'play' ORDER BY at DESC, id DESC LIMIT ?2`,
      )
      .bind(addonId, limit)
      .all<PlayRow>();
    return results.map((r) => ({
      at: r.at,
      mediaType: r.media_type === "series" ? "series" : "movie",
      imdbId: r.imdb_id,
      title: r.title,
      season: r.season,
      episode: r.episode,
      release: r.detail,
    }));
  }

  async recentErrors(addonId: string, limit: number) {
    const { results } = await this.#db
      .prepare(
        `SELECT at, detail FROM events
         WHERE addon_id = ?1 AND kind = 'error' ORDER BY at DESC, id DESC LIMIT ?2`,
      )
      .bind(addonId, limit)
      .all<{ at: string; detail: string | null }>();
    return results.map((r) => ({ at: r.at, detail: r.detail ?? "" }));
  }

  async deleteEventsBefore(before: string) {
    // bounded chunks (events_at index) so one run never holds a long write transaction
    let total = 0;
    for (let i = 0; i < RETENTION_MAX_CHUNKS; i++) {
      const res = await this.#db
        .prepare("DELETE FROM events WHERE id IN (SELECT id FROM events WHERE at < ?1 LIMIT ?2)")
        .bind(before, RETENTION_CHUNK)
        .run();
      total += res.meta.changes;
      if (res.meta.changes < RETENTION_CHUNK) break;
    }
    return total;
  }

  async recordFailedHash(rec: FailedHashRecord) {
    await this.#db
      .prepare(
        `INSERT INTO failed_hashes (hash, reason, until, at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (hash) DO UPDATE SET
           reason = CASE WHEN excluded.until >= failed_hashes.until
                         THEN excluded.reason ELSE failed_hashes.reason END,
           until = max(failed_hashes.until, excluded.until),
           at = excluded.at`,
      )
      .bind(rec.hash, rec.reason, rec.until, rec.at)
      .run();
  }

  async failedHashes(hashes: string[], now: string) {
    const out = new Set<string>();
    const unique = [...new Set(hashes)];
    // D1 binds at most 100 parameters per statement: one statement per FAILED_HASH_CHUNK hashes
    for (let i = 0; i < unique.length; i += FAILED_HASH_CHUNK) {
      const chunk = unique.slice(i, i + FAILED_HASH_CHUNK);
      const marks = chunk.map((_, j) => `?${j + 2}`).join(", ");
      const { results } = await this.#db
        .prepare(`SELECT hash FROM failed_hashes WHERE until > ?1 AND hash IN (${marks})`)
        .bind(now, ...chunk)
        .all<{ hash: string }>();
      for (const r of results) out.add(r.hash);
    }
    return out;
  }

  async deleteExpiredFailedHashes(now: string) {
    const res = await this.#db
      .prepare("DELETE FROM failed_hashes WHERE until <= ?1")
      .bind(now)
      .run();
    return res.meta.changes;
  }
}

/** hashes per failed-hash lookup (plus the `now` parameter stays within D1's 100) */
export const FAILED_HASH_CHUNK = 99;

/** rows deleted per retention statement, and the most statements per run (next run continues) */
export const RETENTION_CHUNK = 5_000;
const RETENTION_MAX_CHUNKS = 40;
