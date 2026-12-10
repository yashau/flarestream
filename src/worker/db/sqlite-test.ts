/**
 * Test-only: the real migrations on Node's built-in SQLite behind a D1-shaped adapter.
 * node:sqlite is imported dynamically because the Worker tsconfig has no Node types; only
 * tests import this file.
 */
import type { SqlDatabase, SqlStatement } from "./d1-repo.ts";

interface NodeStmt {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): { changes: number | bigint };
}
export interface NodeDb {
  exec(sql: string): void;
  prepare(sql: string): NodeStmt;
}

const sqliteModule = "node:sqlite";
const fsModule = "node:fs";
const { DatabaseSync } = (await import(/* @vite-ignore */ sqliteModule)) as {
  DatabaseSync: new (path: string) => NodeDb;
};
export const { readdirSync, readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
  readdirSync: (dir: string) => string[];
  readFileSync: (file: string, enc: "utf8") => string;
};

export function adapter(db: NodeDb): SqlDatabase {
  const stmt = (sql: string, params: unknown[]): SqlStatement => ({
    bind: (...values) => stmt(sql, values),
    first: async <T>() => (db.prepare(sql).get(...params) ?? null) as T | null,
    all: async <T>() => ({ results: db.prepare(sql).all(...params) as T[] }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
  });
  return {
    prepare: (sql) => stmt(sql, []),
    // D1 batch semantics: one transaction, rolled back when any statement throws
    batch: async (stmts) => {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

export const MIGRATIONS_DIR = "migrations"; // vp test runs from the repo root
export const migrationFiles = () =>
  readdirSync(MIGRATIONS_DIR)
    .filter((n) => n.endsWith(".sql"))
    .sort();

/** Applies one migration file the way D1 does: as one transaction (rolled back on error). */
export function applyMigration(db: NodeDb, file: string): void {
  db.exec("BEGIN");
  try {
    db.exec(readFileSync(`${MIGRATIONS_DIR}/${file}`, "utf8"));
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function freshDb(upTo = "~"): NodeDb {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const f of migrationFiles().filter((n) => n < upTo)) applyMigration(db, f);
  return db;
}

/**
 * The repo reads today's schema: tests of an older migration add migration 0016's owner
 * columns (it touches no existing data) before reading through D1Repo.
 */
export const USERS_MIGRATION = "0016_users.sql";
export function applyUsersMigration(db: NodeDb): void {
  applyMigration(db, USERS_MIGRATION);
}
