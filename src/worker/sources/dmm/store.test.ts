/**
 * DmmStore.searchKeys on the real migrations (Node's SQLite): the title search reads at most
 * about `limit` index entries per call, whatever the size of the title, and returns the same
 * rows in the same order as the IN-list query it replaced. Migration 0019 is checked too.
 */
import { describe, expect, it } from "vite-plus/test";
import type { SqlDatabase, SqlStatement } from "../../db/d1-repo.ts";
import { adapter, applyMigration, freshDb, type NodeDb } from "../../db/sqlite-test.ts";
import { DmmStore, type DmmRow } from "./store.ts";

const MIGRATION = "0019_dmm_title_size_index.sql";
const BIG = "family guy";
const BIG_ROWS = 5000;

const hashOf = (n: number) => n.toString(16).padStart(40, "0");

function insert(db: NodeDb, rows: [number, string, number | null, number | null][]): void {
  const stmt = db.prepare(
    "INSERT INTO dmm_torrents (hash, title, size, title_key, year, imported_at) VALUES (?, ?, ?, ?, ?, 0)",
  );
  db.exec("BEGIN");
  for (const [n, key, size, year] of rows) stmt.run(hashOf(n), `${key} ${n}`, size, key, year);
  db.exec("COMMIT");
}

/** a deterministic spread of sizes: distinct, unordered relative to the hash */
const sizeOf = (n: number) => ((n * 7919) % 100_003) * 1_000_000 + n;

/** one big title, a few small ones, and rows of other titles that must never match */
function seeded(upTo?: string): NodeDb {
  const db = freshDb(upTo);
  const rows: [number, string, number | null, number | null][] = [];
  for (let n = 0; n < BIG_ROWS; n++) rows.push([n, BIG, sizeOf(n), 1999 + (n % 3)]);
  for (let n = BIG_ROWS; n < BIG_ROWS + 40; n++) rows.push([n, "family guy us", sizeOf(n), null]);
  for (let n = BIG_ROWS + 40; n < BIG_ROWS + 60; n++)
    rows.push([n, "american dad", sizeOf(n), 2005]);
  insert(db, rows);
  return db;
}

/** node:sqlite's user-defined functions (not in the shared NodeDb shape) */
interface UdfDb {
  function(name: string, options: { deterministic: boolean }, fn: () => number): void;
}

interface Probe {
  db: SqlDatabase;
  /** index entries the last statements visited (rows that reached the WHERE filter) */
  visited: () => number;
  statements: { sql: string; params: unknown[] }[];
}

/**
 * The store over `raw`, counting every row a statement's WHERE sees: a non-deterministic
 * function ANDed into the WHERE runs once per row read from the index and cannot change
 * which index SQLite picks.
 */
function probe(raw: NodeDb): Probe {
  let seen = 0;
  (raw as NodeDb & UdfDb).function("seen", { deterministic: false }, () => {
    seen++;
    return 1;
  });
  const base = adapter(raw);
  const statements: Probe["statements"] = [];
  const wrap = (sql: string, params: unknown[]): SqlStatement => {
    const inner = base.prepare(sql.replaceAll("WHERE ", "WHERE seen() AND ")).bind(...params);
    const record = () => statements.push({ sql, params });
    return {
      bind: (...values) => wrap(sql, values),
      first: <T>() => (record(), inner.first<T>()),
      all: <T>() => (record(), inner.all<T>()),
      run: () => (record(), inner.run()),
    };
  };
  return {
    db: { prepare: (sql) => wrap(sql, []), batch: (stmts) => base.batch(stmts) },
    visited: () => {
      const n = seen;
      seen = 0;
      return n;
    },
    statements,
  };
}

/** the IN-list query searchKeys ran before 0019 (ties broken by hash, as the new one does) */
function legacySearch(db: NodeDb, keys: string[], limit: number, tieBreak = true): DmmRow[] {
  const order = tieBreak ? "size DESC, hash" : "size DESC";
  return db
    .prepare(
      `SELECT hash, title, size, year FROM dmm_torrents WHERE title_key IN (${keys.map(() => "?").join(",")}) ORDER BY ${order} LIMIT ?`,
    )
    .all(...keys, limit) as DmmRow[];
}

const plan = (db: NodeDb, sql: string, params: unknown[]) =>
  (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[]).map(
    (r) => r.detail,
  );

describe("DmmStore.searchKeys", () => {
  it("reads at most about `limit` index entries for a title with thousands of rows", async () => {
    const raw = seeded();
    const p = probe(raw);
    const store = new DmmStore(p.db);
    p.visited();
    const rows = await store.searchKeys([BIG, "family guy us"], 100);
    expect(rows).toHaveLength(100);
    // a merge of two arms reads the rows it returns plus one look-ahead row per arm
    const visited = p.visited();
    expect(visited).toBeGreaterThanOrEqual(100);
    expect(visited).toBeLessThanOrEqual(100 + 2);
  });

  it("is planned on dmm_torrents_title_size with no sort, for one key and for many", async () => {
    const raw = seeded();
    const p = probe(raw);
    const store = new DmmStore(p.db);
    for (const keys of [[BIG], [BIG, "family guy us", "american dad"]]) {
      await store.searchKeys(keys, 1000);
      const { sql, params } = p.statements.at(-1)!;
      const detail = plan(raw, sql, params);
      expect(detail.filter((d) => d.includes("TEMP B-TREE"))).toEqual([]);
      expect(detail.filter((d) => d.startsWith("SEARCH dmm_torrents"))).toEqual(
        keys.map(() => "SEARCH dmm_torrents USING INDEX dmm_torrents_title_size (title_key=?)"),
      );
      expect(detail.some((d) => d.startsWith("SCAN"))).toBe(false);
    }
  });

  it("returns the same rows, in the same order, as the IN-list query", async () => {
    const raw = seeded();
    const store = new DmmStore(adapter(raw));
    const cases: [string[], number][] = [
      [[BIG], 300],
      [[BIG, "family guy us"], 1000],
      [["american dad", BIG, "nothing here"], 1000],
      [["american dad"], 1000],
      [[BIG, "family guy us", "american dad"], BIG_ROWS + 100],
    ];
    for (const [keys, limit] of cases) {
      // distinct sizes: the old query's order was fully defined, even without a tie-break
      expect(await store.searchKeys(keys, limit)).toEqual(legacySearch(raw, keys, limit, false));
    }
  });

  it("orders equal and unknown sizes by hash (largest first, unknown last)", async () => {
    const raw = freshDb();
    insert(raw, [
      [5, "k", 10, null],
      [3, "k", null, null],
      [1, "k", 10, null],
      [4, "k", 20, null],
      [2, "j", 10, null],
      [6, "j", null, null],
      [7, "x", 99, null],
    ]);
    const store = new DmmStore(adapter(raw));
    const got = await store.searchKeys(["k", "j", "k", ""], 10);
    expect(got.map((r) => r.hash)).toEqual([4, 1, 2, 5, 3, 6].map(hashOf));
    expect(got).toEqual(legacySearch(raw, ["k", "j"], 10));
    expect((await store.searchKeys(["k", "j"], 3)).map((r) => r.hash)).toEqual(
      [4, 1, 2].map(hashOf),
    );
    expect(await store.searchKeys([], 10)).toEqual([]);
  });

  it("takes up to 99 keys in one statement", async () => {
    const raw = seeded();
    const store = new DmmStore(adapter(raw));
    const keys = [BIG, ...Array.from({ length: 120 }, (_, i) => `missing ${i}`)];
    expect(await store.searchKeys(keys, 5)).toEqual(legacySearch(raw, [BIG], 5));
  });
});

describe(`migration ${MIGRATION}`, () => {
  const indexes = (db: NodeDb) =>
    db
      .prepare(
        "SELECT name, sql FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'dmm_torrents' AND sql IS NOT NULL ORDER BY name",
      )
      .all();

  it("swaps the (title_key, year) index for (title_key, size DESC) and keeps every row", () => {
    const db = seeded(MIGRATION);
    expect(indexes(db)).toEqual([
      {
        name: "dmm_torrents_title_key",
        sql: "CREATE INDEX dmm_torrents_title_key ON dmm_torrents (title_key, year)",
      },
    ]);
    const before = db.prepare("SELECT * FROM dmm_torrents ORDER BY hash").all();
    applyMigration(db, MIGRATION);
    expect(indexes(db)).toEqual([
      {
        name: "dmm_torrents_title_size",
        sql: "CREATE INDEX dmm_torrents_title_size ON dmm_torrents (title_key, size DESC)",
      },
    ]);
    expect(db.prepare("SELECT * FROM dmm_torrents ORDER BY hash").all()).toEqual(before);
    expect(db.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
  });
});
