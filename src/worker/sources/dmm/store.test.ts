/**
 * DmmStore.searchKeys on the real migrations (Node's SQLite): the title search reads at most
 * about `limit` index entries per call, whatever the size of the title, and returns the same
 * rows in the same order as the IN-list query it replaced. The test database has D1's
 * per-statement limits (5 compound SELECT terms, 100 parameters), so a search D1 would refuse
 * fails here too. Migration 0019 is checked too.
 */
import { describe, expect, it } from "vite-plus/test";
import { D1_MAX_COMPOUND_SELECT, D1_MAX_PARAMS } from "../../db/d1-limits.ts";
import type { SqlDatabase, SqlStatement } from "../../db/d1-repo.ts";
import { adapter, applyMigration, freshDb, type NodeDb } from "../../db/sqlite-test.ts";
import { DmmStore, MAX_SEARCH_KEYS, SEARCH_ARMS, type DmmRow } from "./store.ts";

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

/** the seeded titles */
const BIG_KEYS = [BIG, "family guy us", "american dad"];

/** `n` keys: `real` one per statement (first, then one arm further each time), the rest misses */
function spread(real: string[], n: number): string[] {
  const keys = Array.from({ length: n }, (_, i) => `missing ${i}`);
  real.forEach((k, i) => {
    const at = i * (SEARCH_ARMS + 1);
    if (at < n) keys[at] = k;
  });
  return keys;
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
  /** statements in each db.batch() call */
  batches: number[];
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
  const batches: number[] = [];
  /** the adapter's statement behind each probed one, and how to record it */
  const behind = new WeakMap<SqlStatement, { inner: SqlStatement; record: () => void }>();
  const wrap = (sql: string, params: unknown[]): SqlStatement => {
    const inner = base.prepare(sql.replaceAll("WHERE ", "WHERE seen() AND ")).bind(...params);
    const record = () => statements.push({ sql, params });
    const outer: SqlStatement = {
      bind: (...values) => wrap(sql, values),
      first: <T>() => (record(), inner.first<T>()),
      all: <T>() => (record(), inner.all<T>()),
      run: () => (record(), inner.run()),
    };
    behind.set(outer, { inner, record });
    return outer;
  };
  const unwrap = (s: SqlStatement): SqlStatement => {
    const b = behind.get(s);
    if (!b) throw new Error("not a probed statement");
    b.record();
    return b.inner;
  };
  return {
    db: {
      prepare: (sql) => wrap(sql, []),
      batch: (stmts) => (batches.push(stmts.length), base.batch(stmts.map(unwrap))),
    },
    batches,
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
    for (const keys of [[BIG], [BIG, "family guy us", "american dad"], spread(BIG_KEYS, 30)]) {
      p.statements.length = 0;
      await store.searchKeys(keys, 1000);
      let searched = 0;
      for (const { sql, params } of p.statements) {
        const detail = plan(raw, sql, params);
        expect(detail.filter((d) => d.includes("TEMP B-TREE"))).toEqual([]);
        const searches = detail.filter((d) => d.startsWith("SEARCH dmm_torrents"));
        expect(new Set(searches)).toEqual(
          new Set(["SEARCH dmm_torrents USING INDEX dmm_torrents_title_size (title_key=?)"]),
        );
        expect(searches).toHaveLength(params.length - 1);
        expect(detail.some((d) => d.startsWith("SCAN"))).toBe(false);
        searched += searches.length;
      }
      expect(searched).toBe(keys.length);
    }
  });

  it("keeps every statement within D1's limits, all in one batch, however many keys", async () => {
    expect(SEARCH_ARMS).toBeLessThan(D1_MAX_COMPOUND_SELECT);
    const p = probe(seeded());
    const store = new DmmStore(p.db);
    for (const n of [1, SEARCH_ARMS, SEARCH_ARMS + 1, 30, MAX_SEARCH_KEYS, 120]) {
      p.statements.length = 0;
      p.batches.length = 0;
      await store.searchKeys(spread(BIG_KEYS, n), 10);
      const statements = Math.ceil(Math.min(n, MAX_SEARCH_KEYS) / SEARCH_ARMS);
      expect(p.batches).toEqual([statements]);
      expect(p.statements).toHaveLength(statements);
      for (const { sql, params } of p.statements) {
        // the generated SQL itself, not only the test database's limit
        expect(sql.split(" UNION ALL ").length).toBeLessThanOrEqual(SEARCH_ARMS);
        expect(params.length).toBeLessThanOrEqual(D1_MAX_PARAMS);
      }
    }
  });

  it("runs on a test database that refuses what D1 refuses", () => {
    const raw = freshDb();
    const terms = (n: number) => Array.from({ length: n }, () => "SELECT 1").join(" UNION ALL ");
    expect(raw.prepare(terms(D1_MAX_COMPOUND_SELECT)).all()).toHaveLength(D1_MAX_COMPOUND_SELECT);
    expect(() => raw.prepare(terms(D1_MAX_COMPOUND_SELECT + 1))).toThrow(
      "too many terms in compound SELECT",
    );
    expect(() => raw.prepare(`SELECT ?${D1_MAX_PARAMS + 1}`)).toThrow(/variable number/);
  });

  it("reads at most about `limit` index entries per statement across several statements", async () => {
    const raw = seeded();
    const p = probe(raw);
    const store = new DmmStore(p.db);
    const keys = spread(BIG_KEYS, 30);
    p.visited();
    expect(await store.searchKeys(keys, 100)).toEqual(legacySearch(raw, keys, 100));
    const statements = Math.ceil(keys.length / SEARCH_ARMS);
    expect(p.visited()).toBeLessThanOrEqual(statements * (100 + SEARCH_ARMS));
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
      // keys in different statements of the batch, merged in JS
      [spread(BIG_KEYS, 30), 50],
      [spread(BIG_KEYS, 30), 1000],
      [spread(BIG_KEYS, 30), BIG_ROWS + 100],
      [spread(BIG_KEYS, MAX_SEARCH_KEYS), 3000],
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
    // the same keys in different statements: the merge orders exactly as SQLite does
    const apart = ["k", ...spread([], SEARCH_ARMS - 1), "j"];
    expect(await store.searchKeys(apart, 10)).toEqual(got);
    for (const limit of [1, 2, 3, 4, 5]) {
      expect(await store.searchKeys(apart, limit)).toEqual(legacySearch(raw, ["k", "j"], limit));
    }
  });

  it(`takes up to ${MAX_SEARCH_KEYS} keys`, async () => {
    const raw = seeded();
    const store = new DmmStore(adapter(raw));
    const keys = [...spread([], MAX_SEARCH_KEYS), BIG];
    expect(MAX_SEARCH_KEYS).toBe(99);
    expect(await store.searchKeys(keys, 5)).toEqual([]);
    expect(await store.searchKeys([BIG, ...keys], 5)).toEqual(legacySearch(raw, [BIG], 5));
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
