/**
 * What FlareStream added to each debrid account by playback, and each account's clean-up
 * setting (tables library_added / library_cleanup, migration 0013). Used by
 * src/worker/library-cleanup.ts; nothing the owner added is ever recorded here.
 */
import type { SqlDatabase } from "./d1-repo.ts";

export interface LibraryAddRecord {
  accountId: string;
  /** provider torrent id (TorBox torrent id, Real-Debrid torrent id) */
  itemId: string;
  /** 40-char lowercase info hash */
  hash: string;
  title: string | null;
  addedAt: string;
  /** last successful play of the hash on this account */
  playedAt: string;
}

export interface LibraryCleanupSetting {
  enabled: boolean;
  /** remove after this many days without a play */
  days: number;
}

/** off, 14 days: what an account without a stored setting has */
export const DEFAULT_CLEANUP: LibraryCleanupSetting = { enabled: false, days: 14 };

export interface LibraryStore {
  /** records a torrent this app added (a repeat keeps the first added_at) */
  recordLibraryAdd(rec: LibraryAddRecord): Promise<void>;
  /** marks every recorded torrent of `hash` on the account as played at `at` */
  touchLibraryAdd(accountId: string, hash: string, at: string): Promise<void>;
  listLibraryAdds(accountId: string): Promise<LibraryAddRecord[]>;
  forgetLibraryAdds(accountId: string, itemIds: string[]): Promise<void>;
  getCleanupSetting(accountId: string): Promise<LibraryCleanupSetting>;
  setCleanupSetting(accountId: string, s: LibraryCleanupSetting): Promise<void>;
  /** accounts with the automatic clean-up switched on */
  listCleanupAccounts(): Promise<(LibraryCleanupSetting & { accountId: string })[]>;
}

interface AddRow {
  account_id: string;
  item_id: string;
  hash: string;
  title: string | null;
  added_at: string;
  played_at: string;
}

const toAdd = (r: AddRow): LibraryAddRecord => ({
  accountId: r.account_id,
  itemId: r.item_id,
  hash: r.hash,
  title: r.title,
  addedAt: r.added_at,
  playedAt: r.played_at,
});

export class D1LibraryStore implements LibraryStore {
  readonly #db: SqlDatabase;
  constructor(db: SqlDatabase) {
    this.#db = db;
  }

  async recordLibraryAdd(r: LibraryAddRecord) {
    await this.#db
      .prepare(
        `INSERT INTO library_added (account_id, item_id, hash, title, added_at, played_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (account_id, item_id) DO UPDATE SET played_at = excluded.played_at`,
      )
      .bind(r.accountId, r.itemId, r.hash.toLowerCase(), r.title, r.addedAt, r.playedAt)
      .run();
  }

  async touchLibraryAdd(accountId: string, hash: string, at: string) {
    await this.#db
      .prepare(
        "UPDATE library_added SET played_at = ?3 WHERE account_id = ?1 AND hash = ?2 AND played_at < ?3",
      )
      .bind(accountId, hash.toLowerCase(), at)
      .run();
  }

  async listLibraryAdds(accountId: string) {
    const { results } = await this.#db
      .prepare("SELECT * FROM library_added WHERE account_id = ?1 ORDER BY added_at, item_id")
      .bind(accountId)
      .all<AddRow>();
    return results.map(toAdd);
  }

  async forgetLibraryAdds(accountId: string, itemIds: string[]) {
    if (itemIds.length === 0) return;
    await this.#db.batch(
      itemIds.map((id) =>
        this.#db
          .prepare("DELETE FROM library_added WHERE account_id = ?1 AND item_id = ?2")
          .bind(accountId, id),
      ),
    );
  }

  async getCleanupSetting(accountId: string) {
    const r = await this.#db
      .prepare("SELECT enabled, days FROM library_cleanup WHERE account_id = ?1")
      .bind(accountId)
      .first<{ enabled: number; days: number }>();
    return r ? { enabled: r.enabled === 1, days: r.days } : DEFAULT_CLEANUP;
  }

  async setCleanupSetting(accountId: string, s: LibraryCleanupSetting) {
    await this.#db
      .prepare(
        `INSERT INTO library_cleanup (account_id, enabled, days) VALUES (?1, ?2, ?3)
         ON CONFLICT (account_id) DO UPDATE SET enabled = excluded.enabled, days = excluded.days`,
      )
      .bind(accountId, s.enabled ? 1 : 0, s.days)
      .run();
  }

  async listCleanupAccounts() {
    const { results } = await this.#db
      .prepare("SELECT account_id, days FROM library_cleanup WHERE enabled = 1 ORDER BY account_id")
      .all<{ account_id: string; days: number }>();
    return results.map((r) => ({ accountId: r.account_id, enabled: true, days: r.days }));
  }
}

export class MemoryLibraryStore implements LibraryStore {
  /** `${accountId}|${itemId}` -> record */
  readonly adds = new Map<string, LibraryAddRecord>();
  readonly settings = new Map<string, LibraryCleanupSetting>();

  async recordLibraryAdd(r: LibraryAddRecord) {
    const key = `${r.accountId}|${r.itemId}`;
    const prev = this.adds.get(key);
    this.adds.set(key, {
      ...r,
      hash: r.hash.toLowerCase(),
      ...(prev ? { addedAt: prev.addedAt, title: prev.title } : {}),
    });
  }

  async touchLibraryAdd(accountId: string, hash: string, at: string) {
    for (const r of this.adds.values()) {
      if (r.accountId === accountId && r.hash === hash.toLowerCase() && r.playedAt < at) {
        r.playedAt = at;
      }
    }
  }

  async listLibraryAdds(accountId: string) {
    return [...this.adds.values()]
      .filter((r) => r.accountId === accountId)
      .sort((a, b) => a.addedAt.localeCompare(b.addedAt) || a.itemId.localeCompare(b.itemId))
      .map((r) => ({ ...r }));
  }

  async forgetLibraryAdds(accountId: string, itemIds: string[]) {
    for (const id of itemIds) this.adds.delete(`${accountId}|${id}`);
  }

  async getCleanupSetting(accountId: string) {
    return this.settings.get(accountId) ?? DEFAULT_CLEANUP;
  }

  async setCleanupSetting(accountId: string, s: LibraryCleanupSetting) {
    this.settings.set(accountId, { ...s });
  }

  async listCleanupAccounts() {
    return [...this.settings.entries()]
      .filter(([, s]) => s.enabled)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([accountId, s]) => ({ accountId, ...s }));
  }

  /** with the account (D1 cascades) */
  deleteAccount(accountId: string) {
    this.settings.delete(accountId);
    for (const [k, r] of this.adds) if (r.accountId === accountId) this.adds.delete(k);
  }
}
