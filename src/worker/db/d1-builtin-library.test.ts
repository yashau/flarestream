/**
 * Migration 0010 on the real SQL: stored debrid-library rows (now built in) and every
 * reference to them leave template and addon source selections.
 */
import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import { LEARNED_SOURCE_ID, LIBRARY_SOURCE_ID } from "@shared/sources.ts";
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
const MIGRATION = "0010_builtin_debrid_library.sql";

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

/** the database as it was before 0010, with stored library rows and selections */
function legacyDb(): NodeDb {
  const db = freshDb("0010");
  db.exec(`INSERT INTO debrid_accounts (id, name, provider, api_key_enc, key_hint, created_at)
    VALUES ('acc', 'TB', 'torbox', 'e', 'h', '${T0}')`);
  source(db, "l1", "debrid-library", 0);
  source(db, "y1", "yts", 1);
  source(db, "l2", "debrid-library", 2);
  source(db, "z1", "zilean", 3);
  template(db, "only-library", filters(["l1"]));
  template(db, "mixed", filters(["z1", "l1", "y1", "l2"]));
  template(db, "untouched", filters(["y1"]));
  template(db, "all", filters());
  addon(db, "a-library", filters(["l2"]));
  addon(db, "a-kept", filters(["l1", "z1"]));
  return db;
}

function migrate(db: NodeDb): D1Repo {
  db.exec(readFileSync(`${MIGRATIONS_DIR}/${MIGRATION}`, "utf8"));
  applyUsersMigration(db);
  return new D1Repo(adapter(db));
}

describe(`migration ${MIGRATION}`, () => {
  it("deletes stored debrid-library sources and keeps the others", async () => {
    const db = legacyDb();
    const repo = migrate(db);
    expect(db.prepare("SELECT id, kind FROM sources ORDER BY position").all()).toEqual([
      { id: "y1", kind: "yts" },
      { id: "z1", kind: "zilean" },
    ]);
    expect((await repo.listSources()).map((s) => s.id)).toEqual(["y1", "z1"]);
  });

  it("drops their ids from selections, keeping order; an emptied selection becomes absent", async () => {
    const repo = migrate(legacyDb());
    const t = async (id: string) => repo.getTemplate(id);
    const onlyLibrary = await t("only-library");
    expect("sources" in (onlyLibrary?.filters ?? {})).toBe(false);
    expect(onlyLibrary?.updatedAt).not.toBe(T0);
    expect((await t("mixed"))?.filters).toEqual(filters(["z1", "y1"]));
    expect(await t("untouched")).toMatchObject({ filters: filters(["y1"]), updatedAt: T0 });
    expect(await t("all")).toMatchObject({ filters: filters(), updatedAt: T0 });
    expect((await repo.getAddon("a-library"))?.filters).toEqual(filters());
    expect((await repo.getAddon("a-kept"))?.filters.sources).toEqual(["z1"]);
  });

  it("every addon then searches the built-in library once, whatever its selection", async () => {
    const repo = migrate(legacyDb());
    const load = async (addonId: string) =>
      (
        await loadSources({
          env: makeEnv(),
          integrations: fakeIntegrations().factories,
          records: await repo.listSources(),
          selection: (await repo.getAddon(addonId))?.filters.sources,
          learned: true,
          library: true,
        })
      ).sources.map((s) => s.spec.id);
    expect(await load("a-library")).toEqual([LEARNED_SOURCE_ID, LIBRARY_SOURCE_ID, "y1", "z1"]);
    expect(await load("a-kept")).toEqual([LEARNED_SOURCE_ID, LIBRARY_SOURCE_ID, "z1"]);
  });
});

describe("a stored debrid-library row left behind (migration not applied yet)", () => {
  it("is not loaded next to the built-in one", async () => {
    const db = legacyDb();
    const repo = new D1Repo(adapter(db));
    const loaded = await loadSources({
      env: makeEnv(),
      integrations: fakeIntegrations().factories,
      records: await repo.listSources(),
      learned: true,
      library: true,
    });
    expect(loaded.sources.map((s) => s.spec.id)).toEqual([
      LEARNED_SOURCE_ID,
      LIBRARY_SOURCE_ID,
      "y1",
      "z1",
    ]);
  });
});
