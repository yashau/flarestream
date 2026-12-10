/**
 * D1 access for the DMM hash list tables (migrations/0007_dmm_hashlists.sql).
 * D1 allows at most 100 bound parameters per statement, so multi-row writes are chunked.
 */
import type { SqlDatabase, SqlStatement } from "../../db/d1-repo.ts";
import type { HashlistEntry } from "./hashlist.ts";
import { releaseKey } from "./hashlist.ts";

const MAX_PARAMS = 100;
/** statements per db.batch() call */
const BATCH_STATEMENTS = 50;

export interface PageRef {
  id: string;
  path: string;
  sha: string;
}

export interface DmmRow {
  hash: string;
  title: string;
  size: number | null;
  year: number | null;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function runBatched(db: SqlDatabase, stmts: SqlStatement[]): Promise<number> {
  let changes = 0;
  for (const group of chunk(stmts, BATCH_STATEMENTS)) {
    const res = await db.batch(group);
    for (const r of res) changes += r.meta.changes;
  }
  return changes;
}

/** Multi-row INSERT statements with `cols` columns each, within the parameter limit. */
function multiInsert<T>(
  db: SqlDatabase,
  head: string,
  tail: string,
  cols: number,
  rows: T[],
  values: (row: T) => unknown[],
): SqlStatement[] {
  const perStmt = Math.floor(MAX_PARAMS / cols);
  const tuple = `(${Array.from({ length: cols }, () => "?").join(",")})`;
  return chunk(rows, perStmt).map((group) =>
    db
      .prepare(`${head} VALUES ${group.map(() => tuple).join(",")} ${tail}`)
      .bind(...group.flatMap(values)),
  );
}

export class DmmStore {
  private readonly db: SqlDatabase;

  constructor(db: SqlDatabase) {
    this.db = db;
  }

  async getState(key: string): Promise<string | null> {
    const row = await this.db
      .prepare("SELECT value FROM dmm_state WHERE key = ?")
      .bind(key)
      .first<{ value: string }>();
    return row?.value ?? null;
  }

  async setState(values: Record<string, string>): Promise<void> {
    await this.db.batch(
      Object.entries(values).map(([k, v]) =>
        this.db
          .prepare(
            "INSERT INTO dmm_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          )
          .bind(k, v),
      ),
    );
  }

  /** Records the repo's lists; only new or changed ones are written (and become pending). */
  async upsertPages(pages: PageRef[]): Promise<number> {
    const stmts = multiInsert(
      this.db,
      "INSERT INTO dmm_pages (id, path, sha)",
      "ON CONFLICT(id) DO UPDATE SET path = excluded.path, sha = excluded.sha WHERE dmm_pages.sha <> excluded.sha",
      3,
      pages,
      (p) => [p.id, p.path, p.sha],
    );
    return runBatched(this.db, stmts);
  }

  async pendingPages(limit: number): Promise<PageRef[]> {
    const { results } = await this.db
      .prepare(
        "SELECT id, path, sha FROM dmm_pages WHERE imported_sha IS NOT sha ORDER BY id LIMIT ?",
      )
      .bind(limit)
      .all<PageRef>();
    return results;
  }

  async countPending(): Promise<number> {
    const row = await this.db
      .prepare("SELECT COUNT(*) AS n FROM dmm_pages WHERE imported_sha IS NOT sha")
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  /** Inserts entries whose hash is new; returns how many were inserted. */
  async insertEntries(entries: HashlistEntry[], nowSec: number): Promise<number> {
    const stmts = multiInsert(
      this.db,
      "INSERT INTO dmm_torrents (hash, title, size, title_key, year, imported_at)",
      "ON CONFLICT(hash) DO NOTHING",
      6,
      entries,
      (e) => {
        const { key, year } = releaseKey(e.title);
        return [e.hash, e.title, e.sizeBytes, key, year, nowSec];
      },
    );
    return runBatched(this.db, stmts);
  }

  async markImported(page: PageRef, entries: number, nowSec: number): Promise<void> {
    await this.db
      .prepare("UPDATE dmm_pages SET imported_sha = ?, imported_at = ?, entries = ? WHERE id = ?")
      .bind(page.sha, nowSec, entries, page.id)
      .run();
  }

  /**
   * Torrents whose title key is one of `keys` (at most `limit`, largest first, ties by hash).
   * One arm per key, each read from dmm_torrents_title_size already in (size DESC, hash)
   * order, so SQLite merges the arms and stops at the limit: at most about `limit` index
   * entries are read however many rows a title has (an IN list would read them all and sort).
   */
  async searchKeys(keys: string[], limit: number): Promise<DmmRow[]> {
    const unique = [...new Set(keys.filter(Boolean))].slice(0, MAX_PARAMS - 1);
    if (unique.length === 0) return [];
    const arm = "SELECT hash, title, size, year FROM dmm_torrents WHERE title_key = ?";
    const { results } = await this.db
      .prepare(`${unique.map(() => arm).join(" UNION ALL ")} ORDER BY size DESC, hash LIMIT ?`)
      .bind(...unique, limit)
      .all<DmmRow>();
    return results;
  }
}
