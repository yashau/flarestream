/**
 * Migration 0015 on the real SQL: torbox-search source rows and every reference to them leave
 * template and addon source selections. Before it runs, the store hides such a row.
 */
import { describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import { fakeIntegrations, makeEnv } from "../routes/test-fakes.ts";
import { loadSources } from "../sources/load.ts";
import { D1Repo } from "./d1-repo.ts";
import {
  adapter,
  applyUsersMigration,
  freshDb,
  MIGRATIONS_DIR,
  readFileSync,
  type NodeDb,
} from "./sqlite-test.ts";

const T0 = "2026-01-01T00:00:00.000Z";
const MIGRATION = "0015_drop_torbox_search.sql";

const sql = (v: string) => `'${v.replace(/'/g, "''")}'`;
const filters = (sources?: string[]): FilterProfile =>
  sources ? { ...DEFAULT_FILTERS, sources } : { ...DEFAULT_FILTERS };

/** a torbox-search row carries its settings and an (encrypted) fallback key, like a real one */
function source(db: NodeDb, id: string, kind: string, position: number) {
  const tb = kind === "torbox-search";
  db.exec(`INSERT INTO sources (id, kind, name, position, config, secret_enc, created_at, updated_at)
    VALUES (${sql(id)}, ${sql(kind)}, ${sql(id)}, ${position},
      ${tb ? `'{"checkCache":true}', 'enc-key'` : "'{}', NULL"}, '${T0}', '${T0}')`);
}
function template(db: NodeDb, id: string, f: FilterProfile) {
  db.exec(`INSERT INTO templates (id, name, filters, created_at, updated_at)
    VALUES (${sql(id)}, ${sql(id)}, ${sql(JSON.stringify(f))}, '${T0}', '${T0}')`);
}
function addon(db: NodeDb, id: string, f: FilterProfile) {
  db.exec(`INSERT INTO addons
    (id, token, name, recipient, debrid_account_id, filters, created_at, updated_at)
    VALUES (${sql(id)}, ${sql(`tok-${id}`)}, 'A', 'R', 'acc', ${sql(JSON.stringify(f))}, '${T0}', '${T0}')`);
}

/** the database as it was before 0015, with torbox-search rows and selections */
function legacyDb(): NodeDb {
  const db = freshDb("0015");
  db.exec(`INSERT INTO debrid_accounts (id, name, provider, api_key_enc, key_hint, created_at)
    VALUES ('acc', 'TB', 'torbox', 'e', 'h', '${T0}')`);
  source(db, "tb1", "torbox-search", 0);
  source(db, "y1", "yts", 1);
  source(db, "k1", "knaben", 2);
  template(db, "only-removed", filters(["tb1"]));
  template(db, "mixed", filters(["k1", "tb1", "y1"]));
  template(db, "untouched", filters(["y1"]));
  template(db, "all", filters());
  addon(db, "a-removed", filters(["tb1"]));
  addon(db, "a-kept", filters(["tb1", "k1"]));
  return db;
}

function migrate(db: NodeDb): D1Repo {
  db.exec(readFileSync(`${MIGRATIONS_DIR}/${MIGRATION}`, "utf8"));
  applyUsersMigration(db);
  return new D1Repo(adapter(db));
}

describe("a stored torbox-search source before the migration", () => {
  it("is hidden by the store, logged without its config or secret", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const repo = new D1Repo(adapter(legacyDb()));
      expect((await repo.listSources()).map((s) => s.id)).toEqual(["y1", "k1"]);
      expect(await repo.getSource("tb1")).toBeNull();
      expect(warn).toHaveBeenCalledWith(
        'sources: skipping source tb1 of unknown kind "torbox-search"',
      );
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(/enc-key|checkCache/);
    } finally {
      warn.mockRestore();
    }
  });
});

describe(`migration ${MIGRATION}`, () => {
  it("deletes torbox-search sources and keeps the others", async () => {
    const db = legacyDb();
    const repo = migrate(db);
    expect(db.prepare("SELECT id, kind FROM sources ORDER BY position").all()).toEqual([
      { id: "y1", kind: "yts" },
      { id: "k1", kind: "knaben" },
    ]);
    expect((await repo.listSources()).map((s) => s.id)).toEqual(["y1", "k1"]);
  });

  it("drops removed ids from selections, keeping order; an emptied selection becomes absent", async () => {
    const repo = migrate(legacyDb());
    const t = async (id: string) => repo.getTemplate(id);
    const onlyRemoved = await t("only-removed");
    expect("sources" in (onlyRemoved?.filters ?? {})).toBe(false);
    expect(onlyRemoved?.updatedAt).not.toBe(T0);
    expect((await t("mixed"))?.filters).toEqual(filters(["k1", "y1"]));
    expect(await t("untouched")).toMatchObject({ filters: filters(["y1"]), updatedAt: T0 });
    expect(await t("all")).toMatchObject({ filters: filters(), updatedAt: T0 });
    expect((await repo.getAddon("a-removed"))?.filters).toEqual(filters());
    expect((await repo.getAddon("a-kept"))?.filters.sources).toEqual(["k1"]);
  });

  it("an addon whose selection was emptied searches every enabled source", async () => {
    const repo = migrate(legacyDb());
    const a = await repo.getAddon("a-removed");
    const loaded = await loadSources({
      env: makeEnv(),
      integrations: fakeIntegrations().factories,
      records: await repo.listSources(),
      selection: a?.filters.sources,
      learned: false,
    });
    expect(loaded.sources.map((s) => s.spec.id)).toEqual(["y1", "k1"]);
  });

  it("is a no-op on a database without torbox-search sources or references", async () => {
    const db = freshDb("0015");
    source(db, "y1", "yts", 0);
    template(db, "t", filters(["y1"]));
    const repo = migrate(db);
    expect((await repo.listSources()).map((s) => s.id)).toEqual(["y1"]);
    expect(await repo.getTemplate("t")).toMatchObject({ filters: filters(["y1"]), updatedAt: T0 });
  });
});
