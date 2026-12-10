/**
 * Runs the real SQL (migrations + D1Repo queries) on Node's built-in SQLite through a tiny
 * D1-shaped adapter. node:sqlite is imported dynamically because the Worker tsconfig has no
 * Node types; this file only ever runs under the Node test runner.
 */
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import {
  D1Repo,
  FAILED_HASH_CHUNK,
  RETENTION_CHUNK,
  type SqlDatabase,
  type SqlStatement,
} from "./d1-repo.ts";
import type { AddonRecord } from "./repo.ts";

interface NodeStmt {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): { changes: number | bigint };
}
interface NodeDb {
  exec(sql: string): void;
  prepare(sql: string): NodeStmt;
}

const sqliteModule = "node:sqlite";
const fsModule = "node:fs";
const { DatabaseSync } = (await import(/* @vite-ignore */ sqliteModule)) as {
  DatabaseSync: new (path: string) => NodeDb;
};
const { readdirSync, readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
  readdirSync: (dir: string) => string[];
  readFileSync: (file: string, enc: "utf8") => string;
};

function adapter(db: NodeDb): SqlDatabase {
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

const MIGRATIONS_DIR = "migrations"; // vp test runs from the repo root
const migrationFiles = () =>
  readdirSync(MIGRATIONS_DIR)
    .filter((n) => n.endsWith(".sql"))
    .sort();

function freshDb(upTo = "~"): NodeDb {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const f of migrationFiles().filter((n) => n < upTo)) {
    db.exec(readFileSync(`${MIGRATIONS_DIR}/${f}`, "utf8"));
  }
  return db;
}

const T0 = "2026-12-01T10:00:00.000Z";

function addon(over: Partial<AddonRecord> = {}): AddonRecord {
  return {
    id: "ad1",
    token: "tok1",
    name: "FlareStream",
    recipient: "Alice",
    note: "",
    enabled: true,
    debridAccountId: "acc1",
    templateId: null,
    filters: DEFAULT_FILTERS,
    createdAt: T0,
    updatedAt: T0,
    lastSeenAt: null,
    ...over,
  };
}

let repo: D1Repo;

beforeEach(async () => {
  repo = new D1Repo(adapter(freshDb()));
  await repo.insertAccount({
    id: "acc1",
    name: "TorBox",
    provider: "torbox",
    apiKeyEnc: "enc",
    keyHint: "abcd",
    createdAt: T0,
    maxAddons: 2,
  });
});

describe("D1Repo", () => {
  it("stores accounts and counts addons using them", async () => {
    await repo.insertAddon(addon());
    expect(await repo.listAccounts()).toEqual([
      {
        id: "acc1",
        name: "TorBox",
        provider: "torbox",
        apiKeyEnc: "enc",
        keyHint: "abcd",
        createdAt: T0,
        maxAddons: 2,
        addonCount: 1,
      },
    ]);
    expect(await repo.countAddonsUsingAccount("acc1")).toBe(1);
    await expect(repo.deleteAccount("acc1")).rejects.toThrow(/FOREIGN KEY/);
    await repo.deleteAddon("ad1");
    expect(await repo.deleteAccount("acc1")).toBe(true);
    expect(await repo.getAccount("acc1")).toBeNull();
  });

  it("roundtrips addons, updates and looks up by token", async () => {
    await repo.insertAddon(addon());
    const filters = { ...DEFAULT_FILTERS, maxResults: 7 };
    expect(
      await repo.updateAddon(addon({ enabled: false, token: "tok2", filters, updatedAt: T0 })),
    ).toBe(true);
    expect(await repo.getAddonByToken("tok1")).toBeNull();
    const got = await repo.getAddonByToken("tok2");
    expect(got?.enabled).toBe(false);
    expect(got?.filters.maxResults).toBe(7);
    await repo.touchAddon("ad1", "2026-12-02T00:00:00.000Z");
    expect((await repo.getAddon("ad1"))?.lastSeenAt).toBe("2026-12-02T00:00:00.000Z");
    expect(await repo.updateAddon(addon({ id: "nope" }))).toBe(false);
  });

  it("roundtrips templates", async () => {
    const t = {
      id: "t1",
      name: "4K",
      description: "",
      filters: DEFAULT_FILTERS,
      createdAt: T0,
      updatedAt: T0,
    };
    await repo.insertTemplate(t);
    expect(await repo.updateTemplate({ ...t, name: "UHD" })).toBe(true);
    expect((await repo.listTemplates()).map((x) => x.name)).toEqual(["UHD"]);
    expect(await repo.deleteTemplate("t1")).toBe(true);
    expect(await repo.getTemplate("t1")).toBeNull();
  });

  it("computes summary, daily buckets, recent plays and errors", async () => {
    await repo.insertAddon(addon());
    await repo.insertAddon(addon({ id: "ad2", token: "tok2" }));
    const ev = [
      { addonId: "ad1", kind: "manifest", at: "2026-11-01T00:00:00.000Z" }, // too old
      { addonId: "ad1", kind: "manifest", at: "2026-12-01T01:00:00.000Z" },
      { addonId: "ad1", kind: "search", at: "2026-12-01T02:00:00.000Z", detail: "5" },
      { addonId: "ad1", kind: "search", at: "2026-12-02T02:00:00.000Z", detail: "0" },
      {
        addonId: "ad1",
        kind: "play",
        at: "2026-12-02T03:00:00.000Z",
        mediaType: "series",
        imdbId: "tt0903747",
        title: "Breaking Bad",
        season: 1,
        episode: 2,
        detail: "Breaking.Bad.S01E02.1080p",
      },
      { addonId: "ad1", kind: "error", at: "2026-12-02T04:00:00.000Z", detail: "boom" },
      { addonId: "ad2", kind: "search", at: "2026-12-02T05:00:00.000Z" },
    ] as const;
    for (const e of ev) await repo.insertEvent(e);
    const since = "2026-11-15T00:00:00.000Z";
    const all = await repo.summaryStats(since);
    expect(all.get("ad1")).toEqual({ installs: 1, searches: 2, plays: 1, errors: 1 });
    expect(all.get("ad2")).toEqual({ installs: 0, searches: 1, plays: 0, errors: 0 });
    const one = await repo.summaryStats(since, "ad2");
    expect([...one.keys()]).toEqual(["ad2"]);
    expect(await repo.dailyStats("ad1", since)).toEqual([
      { date: "2026-12-01", searches: 1, plays: 0, errors: 0 },
      { date: "2026-12-02", searches: 1, plays: 1, errors: 1 },
    ]);
    expect(await repo.recentPlays("ad1", 10)).toEqual([
      {
        at: "2026-12-02T03:00:00.000Z",
        mediaType: "series",
        imdbId: "tt0903747",
        title: "Breaking Bad",
        season: 1,
        episode: 2,
        release: "Breaking.Bad.S01E02.1080p",
      },
    ]);
    expect(await repo.recentErrors("ad1", 10)).toEqual([
      { at: "2026-12-02T04:00:00.000Z", detail: "boom" },
    ]);
    await repo.deleteAddon("ad1");
    expect((await repo.summaryStats(since)).has("ad1")).toBe(false);
  });
});

describe("D1Repo account capacity", () => {
  const acc2 = {
    id: "acc2",
    name: "Bob · Real-Debrid",
    provider: "realdebrid" as const,
    apiKeyEnc: "enc2",
    keyHint: "wxyz",
    createdAt: T0,
    maxAddons: 1,
  };

  it("inserts addons only while the account has room", async () => {
    expect(await repo.insertAddon(addon())).toBe(true);
    expect(await repo.insertAddon(addon({ id: "ad2", token: "tok2" }))).toBe(true);
    expect(await repo.insertAddon(addon({ id: "ad3", token: "tok3" }))).toBe(false);
    expect(await repo.getAddon("ad3")).toBeNull();
    const orphan = addon({ id: "ad4", token: "tok4", debridAccountId: "nope" });
    expect(await repo.insertAddon(orphan)).toBe(false);
    expect(await repo.countAddonsUsingAccount("acc1")).toBe(2);
  });

  it("changes the limit only when it stays at or above current usage", async () => {
    await repo.insertAddon(addon());
    await repo.insertAddon(addon({ id: "ad2", token: "tok2" }));
    const cur = await repo.getAccount("acc1");
    if (!cur) throw new Error("missing acc1");
    expect(await repo.updateAccount({ ...cur, maxAddons: 1, name: "Renamed" })).toBe(false);
    expect(await repo.getAccount("acc1")).toMatchObject({ maxAddons: 2, name: "TorBox" });
    expect(await repo.updateAccount({ ...cur, maxAddons: 3, keyHint: "9999" })).toBe(true);
    expect(await repo.getAccount("acc1")).toMatchObject({ maxAddons: 3, keyHint: "9999" });
    expect(await repo.insertAddon(addon({ id: "ad3", token: "tok3" }))).toBe(true);
    expect(await repo.updateAccount({ ...cur, id: "nope" })).toBe(false);
  });

  it("moves an addon only to an account with room, but edits in place on a full one", async () => {
    await repo.insertAccount(acc2);
    await repo.insertAddon(addon());
    const bob = addon({ id: "bob", token: "tokb", debridAccountId: "acc2" });
    await repo.insertAddon(bob);
    expect(await repo.updateAddon(addon({ debridAccountId: "acc2" }))).toBe(false);
    expect((await repo.getAddon("ad1"))?.debridAccountId).toBe("acc1");
    expect(await repo.updateAddon({ ...bob, note: "x" })).toBe(true);
    expect(await repo.updateAddon({ ...bob, debridAccountId: "acc1" })).toBe(true);
    expect(await repo.countAddonsUsingAccount("acc2")).toBe(0);
  });

  it("writes a new account and its addon together, or neither", async () => {
    await repo.insertAccountWithAddon(acc2, addon({ id: "bob", token: "tokb" }));
    expect((await repo.getAddon("bob"))?.debridAccountId).toBe("acc2");
    expect(await repo.countAddonsUsingAccount("acc2")).toBe(1);

    // token collides with "bob": the addon insert fails, so the account insert is rolled back
    const acc3 = { ...acc2, id: "acc3" };
    await expect(
      repo.insertAccountWithAddon(acc3, addon({ id: "carol", token: "tokb" })),
    ).rejects.toThrow(/UNIQUE/);
    expect(await repo.getAccount("acc3")).toBeNull();
    expect(await repo.getAddon("carol")).toBeNull();
  });

  it("migration starts existing accounts at their current usage", async () => {
    const db = freshDb("0003");
    db.exec(`INSERT INTO debrid_accounts (id, name, provider, api_key_enc, key_hint, created_at)
      VALUES ('shared', 'S', 'torbox', 'e', 'h', '${T0}'), ('solo', 'O', 'torbox', 'e', 'h', '${T0}')`);
    for (const id of ["a", "b", "c"]) {
      db.exec(`INSERT INTO addons
        (id, token, name, recipient, debrid_account_id, filters, created_at, updated_at)
        VALUES ('${id}', 't${id}', 'F', 'R', 'shared', '{}', '${T0}', '${T0}')`);
    }
    for (const f of migrationFiles().filter((n) => n >= "0003")) {
      db.exec(readFileSync(`${MIGRATIONS_DIR}/${f}`, "utf8"));
    }
    const migrated = new D1Repo(adapter(db));
    expect((await migrated.getAccount("shared"))?.maxAddons).toBe(3);
    expect((await migrated.getAccount("solo"))?.maxAddons).toBe(1);
    const extra = addon({ id: "d", token: "td", debridAccountId: "shared" });
    expect(await migrated.insertAddon(extra)).toBe(false);
  });
});

describe("D1Repo event retention", () => {
  it("deletes events before the cutoff in chunks and keeps newer ones", async () => {
    await repo.insertAddon(addon());
    const old = RETENTION_CHUNK + 2; // forces a second chunk
    for (let i = 0; i < old; i++) {
      await repo.insertEvent({ addonId: "ad1", kind: "search", at: "2026-01-01T00:00:00.000Z" });
    }
    await repo.insertEvent({ addonId: "ad1", kind: "play", at: "2026-06-01T00:00:00.000Z" });
    await repo.insertEvent({ addonId: "ad1", kind: "search", at: "2026-12-01T00:00:00.000Z" });
    expect(await repo.deleteEventsBefore("2026-06-01T00:00:00.000Z")).toBe(old);
    const left = await repo.summaryStats("2000-01-01T00:00:00.000Z", "ad1");
    expect(left.get("ad1")).toEqual({ installs: 0, searches: 1, plays: 1, errors: 0 });
    expect(await repo.deleteEventsBefore("2026-06-01T00:00:00.000Z")).toBe(0);
  });
});

describe("D1Repo failed hashes", () => {
  const h = (n: number) => n.toString(16).padStart(40, "0");
  const mark = (hash: string, reason: string, until: string) => ({ hash, reason, until, at: T0 });
  const LATER = "2027-01-01T00:00:00.000Z";

  it("returns only hashes still marked at `now`", async () => {
    await repo.recordFailedHash(mark(h(1), "failed", "2026-12-08T10:00:00.000Z"));
    await repo.recordFailedHash(mark(h(2), "blocked", "2027-03-01T10:00:00.000Z"));
    await repo.recordFailedHash(mark(h(3), "failed", "2026-11-30T10:00:00.000Z"));
    const found = await repo.failedHashes([h(1), h(2), h(3), h(4)], T0);
    expect([...found].sort()).toEqual([h(1), h(2)]);
    expect(await repo.failedHashes([], T0)).toEqual(new Set());
  });

  it("keeps the later expiry on repeats, in either order", async () => {
    await repo.recordFailedHash(mark(h(1), "blocked", "2027-03-01T10:00:00.000Z"));
    await repo.recordFailedHash(mark(h(1), "failed", "2026-12-08T10:00:00.000Z"));
    await repo.recordFailedHash(mark(h(2), "failed", "2026-12-08T10:00:00.000Z"));
    await repo.recordFailedHash(mark(h(2), "blocked", "2027-03-01T10:00:00.000Z"));
    expect(await repo.failedHashes([h(1), h(2)], LATER)).toEqual(new Set([h(1), h(2)]));
  });

  it(`looks up more than ${FAILED_HASH_CHUNK} hashes in chunks`, async () => {
    const many = Array.from({ length: 250 }, (_, i) => h(i + 1));
    for (const n of [1, 151, 250]) await repo.recordFailedHash(mark(h(n), "failed", LATER));
    const found = await repo.failedHashes(many, T0);
    expect([...found].sort()).toEqual([h(1), h(151), h(250)]);
  });

  it("retention deletes only expired marks", async () => {
    await repo.recordFailedHash(mark(h(1), "failed", "2026-11-30T10:00:00.000Z"));
    await repo.recordFailedHash(mark(h(2), "failed", "2026-12-08T10:00:00.000Z"));
    expect(await repo.deleteExpiredFailedHashes(T0)).toBe(1);
    const all = await repo.failedHashes([h(1), h(2)], "2000-01-01T00:00:00.000Z");
    expect(all).toEqual(new Set([h(2)]));
  });
});

describe("D1Repo queued events", () => {
  const EPOCH = "2000-01-01T00:00:00.000Z";

  it("stores 'queued' events and counts them per addon, kind and time", async () => {
    await repo.insertAddon(addon());
    await repo.insertAddon(addon({ id: "ad2", token: "tok2" }));
    const ev = (addonId: string, kind: "queued" | "play", at: string) =>
      repo.insertEvent({ addonId, kind, at });
    await ev("ad1", "queued", "2026-12-10T09:00:00.000Z");
    await ev("ad1", "queued", "2026-12-10T10:30:00.000Z");
    await ev("ad1", "queued", "2026-12-10T10:59:00.000Z");
    await ev("ad1", "play", "2026-12-10T10:59:00.000Z");
    await ev("ad2", "queued", "2026-12-10T10:59:00.000Z");
    expect(await repo.countEvents("ad1", "queued", "2026-12-10T10:00:00.000Z")).toBe(2);
    expect(await repo.countEvents("ad1", "play", "2026-12-10T10:00:00.000Z")).toBe(1);
    expect(await repo.countEvents("ad3", "queued", EPOCH)).toBe(0);
  });

  it("migration 0005 keeps existing events and their constraints", async () => {
    const db = freshDb("0005");
    db.exec(`INSERT INTO debrid_accounts (id, name, provider, api_key_enc, key_hint, created_at)
      VALUES ('acc', 'S', 'torbox', 'e', 'h', '${T0}')`);
    db.exec(`INSERT INTO addons
      (id, token, name, recipient, debrid_account_id, filters, created_at, updated_at)
      VALUES ('a', 'ta', 'F', 'R', 'acc', '{}', '${T0}', '${T0}')`);
    db.exec(`INSERT INTO events (id, addon_id, kind, at, detail)
      VALUES (41, 'a', 'play', '${T0}', 'x'), (42, 'a', 'error', '${T0}', 'y')`);
    const insert = (addonId: string, kind: string) => () =>
      db.exec(`INSERT INTO events (addon_id, kind, at) VALUES ('${addonId}', '${kind}', '${T0}')`);
    expect(insert("a", "queued")).toThrow(/CHECK/);
    for (const f of migrationFiles().filter((n) => n >= "0005")) {
      db.exec(readFileSync(`${MIGRATIONS_DIR}/${f}`, "utf8"));
    }
    const migrated = new D1Repo(adapter(db));
    await migrated.insertEvent({ addonId: "a", kind: "queued", at: T0 });
    expect(await migrated.countEvents("a", "play", EPOCH)).toBe(1);
    expect(await migrated.countEvents("a", "queued", EPOCH)).toBe(1);
    expect(await migrated.recentErrors("a", 5)).toEqual([{ at: T0, detail: "y" }]);
    expect(insert("a", "bogus")).toThrow(/CHECK/);
    expect(insert("nope", "play")).toThrow(/FOREIGN KEY/);
  });
});
