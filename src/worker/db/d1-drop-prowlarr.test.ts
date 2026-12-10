/**
 * Migration 0008 on the real SQL: removed-kind source rows and every reference to them (and
 * to the former Worker-secrets source id) leave template and addon source selections.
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
const MIGRATION = "0008_drop_prowlarr.sql";
const REMOVED_ENV_ID = "env:prowlarr";

const sql = (v: string) => `'${v.replace(/'/g, "''")}'`;
const filters = (sources?: string[]): FilterProfile =>
  sources ? { ...DEFAULT_FILTERS, sources } : { ...DEFAULT_FILTERS };

function source(db: NodeDb, id: string, kind: string, position: number) {
  db.exec(`INSERT INTO sources (id, kind, name, position, config, created_at, updated_at)
    VALUES (${sql(id)}, ${sql(kind)}, ${sql(id)}, ${position}, '{"url":"https://x.example"}', '${T0}', '${T0}')`);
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

/** the database as it was before 0008, with Prowlarr rows and selections */
function legacyDb(): NodeDb {
  const db = freshDb("0008");
  db.exec(`INSERT INTO debrid_accounts (id, name, provider, api_key_enc, key_hint, created_at)
    VALUES ('acc', 'TB', 'torbox', 'e', 'h', '${T0}')`);
  source(db, "p1", "prowlarr", 0);
  source(db, "j1", "torznab", 1);
  source(db, "z1", "zilean", 2);
  template(db, "only-env", filters([REMOVED_ENV_ID]));
  template(db, "mixed", filters(["z1", "p1", REMOVED_ENV_ID, "j1"]));
  template(db, "untouched", filters(["j1"]));
  template(db, "all", filters());
  addon(db, "a-removed", filters(["p1", REMOVED_ENV_ID]));
  addon(db, "a-kept", filters([REMOVED_ENV_ID, "j1"]));
  return db;
}

function migrate(db: NodeDb): D1Repo {
  db.exec(readFileSync(`${MIGRATIONS_DIR}/${MIGRATION}`, "utf8"));
  applyUsersMigration(db);
  return new D1Repo(adapter(db));
}

describe(`migration ${MIGRATION}`, () => {
  it("deletes removed-kind sources and keeps the others", async () => {
    const db = legacyDb();
    const repo = migrate(db);
    // the rows themselves are gone (the store would only hide them)
    expect(db.prepare("SELECT id, kind FROM sources ORDER BY position").all()).toEqual([
      { id: "j1", kind: "torznab" },
      { id: "z1", kind: "zilean" },
    ]);
    expect((await repo.listSources()).map((s) => [s.id, s.kind])).toEqual([
      ["j1", "torznab"],
      ["z1", "zilean"],
    ]);
  });

  it("drops removed ids from selections, keeping order; an emptied selection becomes absent", async () => {
    const repo = migrate(legacyDb());
    const t = async (id: string) => repo.getTemplate(id);
    const onlyEnv = await t("only-env");
    expect(onlyEnv?.filters.sources).toBeUndefined();
    expect("sources" in (onlyEnv?.filters ?? {})).toBe(false);
    expect(onlyEnv?.updatedAt).not.toBe(T0);
    expect((await t("mixed"))?.filters.sources).toEqual(["z1", "j1"]);
    // untouched rows keep their filters and timestamp
    expect(await t("untouched")).toMatchObject({ filters: filters(["j1"]), updatedAt: T0 });
    expect(await t("all")).toMatchObject({ filters: filters(), updatedAt: T0 });
    // the rest of the profile survives the JSON rewrite
    expect((await t("mixed"))?.filters).toEqual(filters(["z1", "j1"]));
    expect((await repo.getAddon("a-removed"))?.filters).toEqual(filters());
    expect((await repo.getAddon("a-kept"))?.filters.sources).toEqual(["j1"]);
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
    expect(loaded.sources.map((s) => s.spec.id)).toEqual(["builtin:learned", "j1", "z1"]);
    expect(loaded.warnings).toEqual([]);
  });

  it("is a no-op on a database without removed sources or references", async () => {
    const db = freshDb("0008");
    source(db, "j1", "torznab", 0);
    template(db, "t", filters(["j1"]));
    const repo = migrate(db);
    expect((await repo.listSources()).map((s) => s.id)).toEqual(["j1"]);
    expect(await repo.getTemplate("t")).toMatchObject({ filters: filters(["j1"]), updatedAt: T0 });
  });
});
