/**
 * Test-only: the real migrations on Node's built-in SQLite (with D1's per-statement limits)
 * behind the D1-shaped adapter, so the hash list SQL runs for real. Only tests load this.
 */
import type { SqlDatabase } from "../../db/d1-repo.ts";
import { adapter, freshDb, type NodeDb } from "../../db/sqlite-test.ts";

export type { NodeDb };

export interface TestDb {
  db: SqlDatabase;
  raw: NodeDb;
}

export async function migratedDb(): Promise<TestDb> {
  const raw = freshDb();
  return { db: adapter(raw), raw };
}
