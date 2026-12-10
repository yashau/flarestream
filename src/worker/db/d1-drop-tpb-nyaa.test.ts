/**
 * Migration 0009 on the real SQL: tpb and nyaa source rows and every reference to them leave
 * template and addon source selections.
 */
import { describe, expect, it } from "vite-plus/test";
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
const MIGRATION = "0009_drop_tpb_nyaa.sql";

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

/** the database as it was before 0009, with tpb and nyaa rows and selections */
function legacyDb(): NodeDb {
  const db = freshDb("0009");
  db.exec(`INSERT INTO debrid_accounts (id, name, provider, api_key_enc, key_hint, created_at)
    VALUES ('acc', 'TB', 'torbox', 'e', 'h', '${T0}')`);
  source(db, "t1", "tpb", 0);
  source(db, "y1", "yts", 1);
  source(db, "n1", "nyaa", 2);
  source(db, "s1", "seadex", 3);
  template(db, "only-removed", filters(["n1", "t1"]));
  template(db, "mixed", filters(["s1", "t1", "y1", "n1"]));
  template(db, "untouched", filters(["y1"]));
  template(db, "all", filters());
  addon(db, "a-removed", filters(["t1"]));
  addon(db, "a-kept", filters(["n1", "s1"]));
  return db;
}

function migrate(db: NodeDb): D1Repo {
  db.exec(readFileSync(`${MIGRATIONS_DIR}/${MIGRATION}`, "utf8"));
  applyUsersMigration(db);
  return new D1Repo(adapter(db));
}

describe(`migration ${MIGRATION}`, () => {
  it("deletes tpb and nyaa sources and keeps the others", async () => {
    const db = legacyDb();
    const repo = migrate(db);
    // the rows themselves are gone (the store would only hide them)
    expect(db.prepare("SELECT id, kind FROM sources ORDER BY position").all()).toEqual([
      { id: "y1", kind: "yts" },
      { id: "s1", kind: "seadex" },
    ]);
    expect((await repo.listSources()).map((s) => [s.id, s.kind])).toEqual([
      ["y1", "yts"],
      ["s1", "seadex"],
    ]);
  });

  it("drops removed ids from selections, keeping order; an emptied selection becomes absent", async () => {
    const repo = migrate(legacyDb());
    const t = async (id: string) => repo.getTemplate(id);
    const onlyRemoved = await t("only-removed");
    expect(onlyRemoved?.filters.sources).toBeUndefined();
    expect("sources" in (onlyRemoved?.filters ?? {})).toBe(false);
    expect(onlyRemoved?.updatedAt).not.toBe(T0);
    expect((await t("mixed"))?.filters.sources).toEqual(["s1", "y1"]);
    // untouched rows keep their filters and timestamp
    expect(await t("untouched")).toMatchObject({ filters: filters(["y1"]), updatedAt: T0 });
    expect(await t("all")).toMatchObject({ filters: filters(), updatedAt: T0 });
    // the rest of the profile survives the JSON rewrite
    expect((await t("mixed"))?.filters).toEqual(filters(["s1", "y1"]));
    expect((await repo.getAddon("a-removed"))?.filters).toEqual(filters());
    expect((await repo.getAddon("a-kept"))?.filters.sources).toEqual(["s1"]);
  });

  it("an addon whose selection was emptied searches every enabled source", async () => {
    const repo = migrate(legacyDb());
    const a = await repo.getAddon("a-removed");
    const loaded = await loadSources({
      env: makeEnv(),
      integrations: fakeIntegrations().factories,
      records: await repo.listSources(),
      selection: a?.filters.sources,
      learned: true,
    });
    expect(loaded.sources.map((s) => s.spec.id)).toEqual(["builtin:learned", "y1", "s1"]);
    expect(loaded.warnings).toEqual([]);
  });

  it("is a no-op on a database without removed sources or references", async () => {
    const db = freshDb("0009");
    source(db, "y1", "yts", 0);
    template(db, "t", filters(["y1"]));
    const repo = migrate(db);
    expect((await repo.listSources()).map((s) => s.id)).toEqual(["y1"]);
    expect(await repo.getTemplate("t")).toMatchObject({ filters: filters(["y1"]), updatedAt: T0 });
  });
});
