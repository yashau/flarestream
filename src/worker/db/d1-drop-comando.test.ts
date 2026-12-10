/**
 * Migration 0014 on the real SQL: comando source rows and every reference to them leave
 * template and addon source selections. Before it runs, a stored comando row is never loaded.
 */
import { describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import type { SourceKind } from "@shared/sources.ts";
import { fakeIntegrations, makeEnv } from "../routes/test-fakes.ts";
import { loadSources } from "../sources/load.ts";
import { D1Repo } from "./d1-repo.ts";
import type { SourceRecord } from "./source-store.ts";
import {
  adapter,
  applyUsersMigration,
  freshDb,
  MIGRATIONS_DIR,
  readFileSync,
  type NodeDb,
} from "./sqlite-test.ts";

const T0 = "2026-01-01T00:00:00.000Z";
const MIGRATION = "0014_drop_comando.sql";

const sql = (v: string) => `'${v.replace(/'/g, "''")}'`;
const filters = (sources?: string[]): FilterProfile =>
  sources ? { ...DEFAULT_FILTERS, sources } : { ...DEFAULT_FILTERS };

function source(db: NodeDb, id: string, kind: string, position: number) {
  db.exec(`INSERT INTO sources (id, kind, name, position, config, created_at, updated_at)
    VALUES (${sql(id)}, ${sql(kind)}, ${sql(id)}, ${position}, '{}', '${T0}', '${T0}')`);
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

/** the database as it was before 0014, with comando rows and selections */
function legacyDb(): NodeDb {
  const db = freshDb("0014");
  db.exec(`INSERT INTO debrid_accounts (id, name, provider, api_key_enc, key_hint, created_at)
    VALUES ('acc', 'TB', 'torbox', 'e', 'h', '${T0}')`);
  source(db, "c1", "comando", 0);
  source(db, "y1", "yts", 1);
  source(db, "r1", "rutor", 2);
  template(db, "only-removed", filters(["c1"]));
  template(db, "mixed", filters(["r1", "c1", "y1"]));
  template(db, "untouched", filters(["y1"]));
  template(db, "all", filters());
  addon(db, "a-removed", filters(["c1"]));
  addon(db, "a-kept", filters(["c1", "r1"]));
  return db;
}

function migrate(db: NodeDb): D1Repo {
  db.exec(readFileSync(`${MIGRATIONS_DIR}/${MIGRATION}`, "utf8"));
  applyUsersMigration(db);
  return new D1Repo(adapter(db));
}

const load = async (records: SourceRecord[], selection?: string[]) =>
  loadSources({
    env: makeEnv(),
    integrations: fakeIntegrations().factories,
    records,
    selection,
    learned: false,
  });

describe("a stored comando source before the migration", () => {
  it("is hidden by the store and never loaded", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const repo = new D1Repo(adapter(legacyDb()));
      expect((await repo.listSources()).map((s) => s.id)).toEqual(["y1", "r1"]);
      expect(await repo.getSource("c1")).toBeNull();
      expect(warn).toHaveBeenCalledWith('sources: skipping source c1 of unknown kind "comando"');
    } finally {
      warn.mockRestore();
    }
  });

  it("is skipped by the loader even when a record of it gets through", async () => {
    const rec = (id: string, kind: string): SourceRecord => ({
      id,
      kind: kind as SourceKind,
      name: id,
      enabled: true,
      position: 0,
      config: {},
      secretEnc: null,
      keyHint: null,
      createdAt: T0,
      updatedAt: T0,
    });
    const loaded = await load([rec("c1", "comando"), rec("y1", "yts")]);
    expect(loaded.sources.map((s) => s.spec.id)).toEqual(["y1"]);
    expect(loaded.warnings).toEqual([]);
    // creating it would throw (no factory); the loader never hands it out
    expect((await load([rec("c1", "comando")], ["c1"])).sources).toEqual([]);
  });
});

describe(`migration ${MIGRATION}`, () => {
  it("deletes comando sources and keeps the others", async () => {
    const db = legacyDb();
    const repo = migrate(db);
    expect(db.prepare("SELECT id, kind FROM sources ORDER BY position").all()).toEqual([
      { id: "y1", kind: "yts" },
      { id: "r1", kind: "rutor" },
    ]);
    expect((await repo.listSources()).map((s) => [s.id, s.kind])).toEqual([
      ["y1", "yts"],
      ["r1", "rutor"],
    ]);
  });

  it("drops removed ids from selections, keeping order; an emptied selection becomes absent", async () => {
    const repo = migrate(legacyDb());
    const t = async (id: string) => repo.getTemplate(id);
    const onlyRemoved = await t("only-removed");
    expect("sources" in (onlyRemoved?.filters ?? {})).toBe(false);
    expect(onlyRemoved?.updatedAt).not.toBe(T0);
    expect((await t("mixed"))?.filters).toEqual(filters(["r1", "y1"]));
    expect(await t("untouched")).toMatchObject({ filters: filters(["y1"]), updatedAt: T0 });
    expect(await t("all")).toMatchObject({ filters: filters(), updatedAt: T0 });
    expect((await repo.getAddon("a-removed"))?.filters).toEqual(filters());
    expect((await repo.getAddon("a-kept"))?.filters.sources).toEqual(["r1"]);
  });

  it("an addon whose selection was emptied searches every enabled source", async () => {
    const repo = migrate(legacyDb());
    const a = await repo.getAddon("a-removed");
    const loaded = await load(await repo.listSources(), a?.filters.sources);
    expect(loaded.sources.map((s) => s.spec.id)).toEqual(["y1", "r1"]);
  });

  it("is a no-op on a database without comando sources or references", async () => {
    const db = freshDb("0014");
    source(db, "y1", "yts", 0);
    template(db, "t", filters(["y1"]));
    const repo = migrate(db);
    expect((await repo.listSources()).map((s) => s.id)).toEqual(["y1"]);
    expect(await repo.getTemplate("t")).toMatchObject({ filters: filters(["y1"]), updatedAt: T0 });
  });
});
