/**
 * Migration 0018 on the real SQL: debrid_accounts takes any provider id, and the rebuild
 * keeps every row of the account and of everything that references it (addons, library
 * clean-up, grants), with the owner index and triggers. Applied like D1 does: one
 * transaction, foreign keys on.
 */
import { describe, expect, it } from "vite-plus/test";
import { applyMigration, freshDb, type NodeDb } from "./sqlite-test.ts";

const T0 = "2026-01-01T00:00:00.000Z";
const MIGRATION = "0018_debrid_provider_any.sql";

/** the database as it was before 0018, with rows in every table that references accounts */
function legacyDb(): NodeDb {
  const db = freshDb("0018");
  db.exec(`
    INSERT INTO users (id, email, nickname, role, disabled, created_at, updated_at)
      VALUES ('u1', 'person@example.com', 'P', 'user', 0, '${T0}', '${T0}');
    INSERT INTO debrid_accounts
      (id, name, provider, api_key_enc, key_hint, created_at, max_addons, owner_user_id)
      VALUES ('acc1', 'One', 'torbox', 'enc1', 'h1', '${T0}', 3, 'bootstrap'),
             ('acc2', 'Two', 'realdebrid', 'enc2', 'h2', '${T0}', 1, 'u1');
    INSERT INTO addons (id, token, name, recipient, debrid_account_id, filters, created_at, updated_at)
      VALUES ('ad1', 'tok1', 'A', 'R', 'acc1', '{}', '${T0}', '${T0}'),
             ('ad2', 'tok2', 'B', 'R', 'acc2', '{}', '${T0}', '${T0}');
    INSERT INTO events (addon_id, kind, at) VALUES ('ad1', 'play', '${T0}');
    INSERT INTO library_added (account_id, item_id, hash, title, added_at, played_at)
      VALUES ('acc1', '7', '${"a".repeat(40)}', 'T', '${T0}', '${T0}');
    INSERT INTO library_cleanup (account_id, enabled, days) VALUES ('acc1', 1, 9);
    INSERT INTO user_debrid_grants (user_id, account_id, created_at) VALUES ('u1', 'acc1', '${T0}');
  `);
  return db;
}

/** as D1 applies it: one transaction */
const migrate = (db: NodeDb) => applyMigration(db, MIGRATION);

const rows = (db: NodeDb, sql: string) => db.prepare(sql).all();
const count = (db: NodeDb, table: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const insertAccount = (db: NodeDb, id: string, provider: string, owner = "bootstrap") =>
  db.exec(`INSERT INTO debrid_accounts (id, name, provider, api_key_enc, key_hint, created_at, owner_user_id)
    VALUES ('${id}', 'N', '${provider}', 'e', 'h', '${T0}', '${owner}')`);

describe("migration 0018 (any debrid provider)", () => {
  it("refused an unknown provider before", () => {
    expect(() => insertAccount(legacyDb(), "acc3", "newservice")).toThrow(/CHECK/);
  });

  it("accepts any non-empty provider after, and still refuses an empty one", () => {
    const db = legacyDb();
    migrate(db);
    insertAccount(db, "acc3", "newservice");
    expect(count(db, "debrid_accounts")).toBe(3);
    expect(() => insertAccount(db, "acc4", "")).toThrow(/CHECK/);
  });

  it("keeps every account and every row that references one", () => {
    const db = legacyDb();
    const before = {
      accounts: rows(db, "SELECT * FROM debrid_accounts ORDER BY id"),
      addons: rows(db, "SELECT * FROM addons ORDER BY id"),
      added: rows(db, "SELECT * FROM library_added"),
      cleanup: rows(db, "SELECT * FROM library_cleanup"),
      grants: rows(db, "SELECT * FROM user_debrid_grants"),
    };
    migrate(db);
    expect(rows(db, "SELECT * FROM debrid_accounts ORDER BY id")).toEqual(before.accounts);
    expect(rows(db, "SELECT * FROM addons ORDER BY id")).toEqual(before.addons);
    expect(rows(db, "SELECT * FROM library_added")).toEqual(before.added);
    expect(rows(db, "SELECT * FROM library_cleanup")).toEqual(before.cleanup);
    expect(rows(db, "SELECT * FROM user_debrid_grants")).toEqual(before.grants);
    expect(count(db, "events")).toBe(1);
    expect(rows(db, "PRAGMA foreign_key_check")).toEqual([]);
    expect(
      rows(db, "SELECT name FROM sqlite_schema WHERE name LIKE 'keep_%'").map((r) => r),
    ).toEqual([]);
  });

  it("keeps the foreign keys, cascades, owner index and owner triggers", () => {
    const db = legacyDb();
    migrate(db);
    const index = rows(
      db,
      "SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'debrid_accounts'",
    );
    expect(index).toContainEqual({ name: "debrid_accounts_owner" });
    // an addon can't point at a missing account
    expect(() =>
      db.exec(`INSERT INTO addons (id, token, name, recipient, debrid_account_id, filters, created_at, updated_at)
        VALUES ('ad9', 'tok9', 'A', 'R', 'missing', '{}', '${T0}', '${T0}')`),
    ).toThrow(/FOREIGN KEY/);
    // the owner must exist (insert and update)
    expect(() => insertAccount(db, "acc5", "torbox", "nobody")).toThrow(/owner_user_id/);
    expect(() =>
      db.exec("UPDATE debrid_accounts SET owner_user_id = 'nobody' WHERE id = 'acc1'"),
    ).toThrow(/owner_user_id/);
    // a user who owns an account can't be deleted
    expect(() => db.exec("DELETE FROM users WHERE id = 'u1'")).toThrow(/still owns rows/);
    // deleting an account still cascades to its clean-up rows and grants
    db.exec("DELETE FROM addons WHERE debrid_account_id = 'acc1'");
    db.exec("DELETE FROM debrid_accounts WHERE id = 'acc1'");
    expect(count(db, "library_added")).toBe(0);
    expect(count(db, "library_cleanup")).toBe(0);
    expect(count(db, "user_debrid_grants")).toBe(0);
  });
});
