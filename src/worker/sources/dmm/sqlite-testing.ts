/**
 * Test-only: the real migrations on Node's built-in SQLite behind a D1-shaped adapter, so
 * the hash list SQL runs for real. node:sqlite / node:fs are imported dynamically (the Worker
 * tsconfig has no Node types); this module is only ever loaded by tests.
 */
import type { SqlDatabase, SqlStatement } from "../../db/d1-repo.ts";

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

export interface TestDb {
  db: SqlDatabase;
  raw: NodeDb;
  /** statements run, for counting D1 calls */
  statements: string[];
  batches: number;
}

export async function migratedDb(): Promise<TestDb> {
  const { DatabaseSync } = (await import(/* @vite-ignore */ sqliteModule)) as {
    DatabaseSync: new (path: string) => NodeDb;
  };
  const { readdirSync, readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
    readdirSync: (dir: string) => string[];
    readFileSync: (file: string, enc: "utf8") => string;
  };
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON");
  for (const f of readdirSync("migrations")
    .filter((n) => n.endsWith(".sql"))
    .sort()) {
    raw.exec(readFileSync(`migrations/${f}`, "utf8"));
  }
  const out: TestDb = { db: null as unknown as SqlDatabase, raw, statements: [], batches: 0 };
  const stmt = (sql: string, params: unknown[]): SqlStatement => ({
    bind: (...values) => stmt(sql, values),
    first: async <T>() => {
      out.statements.push(sql);
      return (raw.prepare(sql).get(...params) ?? null) as T | null;
    },
    all: async <T>() => {
      out.statements.push(sql);
      return { results: raw.prepare(sql).all(...params) as T[] };
    },
    run: async () => {
      out.statements.push(sql);
      return { meta: { changes: Number(raw.prepare(sql).run(...params).changes) } };
    },
  });
  out.db = {
    prepare: (sql) => stmt(sql, []),
    batch: async (stmts) => {
      out.batches++;
      raw.exec("BEGIN");
      try {
        const res = [];
        for (const s of stmts) res.push(await s.run());
        raw.exec("COMMIT");
        return res;
      } catch (err) {
        raw.exec("ROLLBACK");
        throw err;
      }
    },
  };
  return out;
}
