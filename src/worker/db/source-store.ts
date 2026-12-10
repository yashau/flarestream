/**
 * Storage for configured torrent sources (table `sources`, migration 0006). Part of Repo.
 */
import { SOURCE_KINDS, type SourceKind, type SourceLastTest } from "@shared/sources.ts";
import type { SqlDatabase } from "./d1-repo.ts";

export interface SourceRecord {
  id: string;
  kind: SourceKind;
  name: string;
  enabled: boolean;
  position: number;
  /** validated per kind by the routes / registry */
  config: Record<string, unknown>;
  /** AES-GCM ciphertext (lib/crypto.ts) of the API key / addon URL, or null */
  secretEnc: string | null;
  keyHint: string | null;
  /** the most recent admin test search (written only by setSourceLastTest) */
  lastTest?: SourceLastTest | null;
  createdAt: string;
  updatedAt: string;
}

export interface SourceStore {
  /** ordered by position, then creation */
  listSources(): Promise<SourceRecord[]>;
  getSource(id: string): Promise<SourceRecord | null>;
  insertSource(rec: SourceRecord): Promise<void>;
  /** writes every mutable column; false when it does not exist */
  updateSource(rec: SourceRecord): Promise<boolean>;
  deleteSource(id: string): Promise<boolean>;
  /** stores the latest test result; false when the source does not exist */
  setSourceLastTest(id: string, test: SourceLastTest): Promise<boolean>;
}

interface SourceRow {
  id: string;
  kind: string;
  name: string;
  enabled: number;
  position: number;
  config: string;
  secret_enc: string | null;
  key_hint: string | null;
  last_test: string | null;
  created_at: string;
  updated_at: string;
}

const isKind = (k: string): k is SourceKind => (SOURCE_KINDS as readonly string[]).includes(k);

function parseConfig(text: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function parseLastTest(text: string | null): SourceLastTest | null {
  if (!text) return null;
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && "at" in v ? (v as SourceLastTest) : null;
  } catch {
    return null;
  }
}

/**
 * null for rows of a kind this build doesn't know (a removed kind, or a rollback): such a
 * source is skipped everywhere, with a log line (id and kind only, never config or secret).
 */
function toRecord(r: SourceRow): SourceRecord | null {
  if (!isKind(r.kind)) {
    console.warn(`sources: skipping source ${r.id} of unknown kind "${r.kind}"`);
    return null;
  }
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    enabled: r.enabled === 1,
    position: r.position,
    config: parseConfig(r.config),
    secretEnc: r.secret_enc,
    keyHint: r.key_hint,
    lastTest: parseLastTest(r.last_test),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const COLUMNS =
  "id, kind, name, enabled, position, config, secret_enc, key_hint, created_at, updated_at";
const READ_COLUMNS = `${COLUMNS}, last_test`;

export class D1SourceStore implements SourceStore {
  readonly #db: SqlDatabase;
  constructor(db: SqlDatabase) {
    this.#db = db;
  }

  async listSources() {
    const { results } = await this.#db
      .prepare(`SELECT ${READ_COLUMNS} FROM sources ORDER BY position, created_at, id`)
      .all<SourceRow>();
    return results.map(toRecord).filter((r): r is SourceRecord => r !== null);
  }

  async getSource(id: string) {
    const row = await this.#db
      .prepare(`SELECT ${READ_COLUMNS} FROM sources WHERE id = ?1`)
      .bind(id)
      .first<SourceRow>();
    return row ? toRecord(row) : null;
  }

  async insertSource(r: SourceRecord) {
    await this.#db
      .prepare(`INSERT INTO sources (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`)
      .bind(
        r.id,
        r.kind,
        r.name,
        r.enabled ? 1 : 0,
        r.position,
        JSON.stringify(r.config),
        r.secretEnc,
        r.keyHint,
        r.createdAt,
        r.updatedAt,
      )
      .run();
  }

  async updateSource(r: SourceRecord) {
    const res = await this.#db
      .prepare(
        `UPDATE sources SET name = ?2, enabled = ?3, position = ?4, config = ?5, secret_enc = ?6,
           key_hint = ?7, updated_at = ?8 WHERE id = ?1`,
      )
      .bind(
        r.id,
        r.name,
        r.enabled ? 1 : 0,
        r.position,
        JSON.stringify(r.config),
        r.secretEnc,
        r.keyHint,
        r.updatedAt,
      )
      .run();
    return res.meta.changes > 0;
  }

  async deleteSource(id: string) {
    const res = await this.#db.prepare("DELETE FROM sources WHERE id = ?1").bind(id).run();
    return res.meta.changes > 0;
  }

  async setSourceLastTest(id: string, test: SourceLastTest) {
    const res = await this.#db
      .prepare("UPDATE sources SET last_test = ?2 WHERE id = ?1")
      .bind(id, JSON.stringify(test))
      .run();
    return res.meta.changes > 0;
  }
}

export class MemorySourceStore implements SourceStore {
  sources = new Map<string, SourceRecord>();
  /** bumped on every insert, delete and edit, like migration 0012's sources_revision */
  revision = 0;

  async listSources() {
    return [...this.sources.values()]
      .sort(
        (a, b) =>
          a.position - b.position ||
          a.createdAt.localeCompare(b.createdAt) ||
          a.id.localeCompare(b.id),
      )
      .map((r) => structuredClone(r));
  }
  async getSource(id: string) {
    const r = this.sources.get(id);
    return r ? structuredClone(r) : null;
  }
  async insertSource(r: SourceRecord) {
    if (this.sources.has(r.id)) throw new Error("UNIQUE constraint failed: sources.id");
    this.sources.set(r.id, structuredClone(r));
    this.revision++;
  }
  async updateSource(r: SourceRecord) {
    const prev = this.sources.get(r.id);
    if (!prev) return false;
    this.sources.set(r.id, {
      ...structuredClone(r),
      kind: prev.kind,
      createdAt: prev.createdAt,
      lastTest: prev.lastTest ?? null,
    });
    this.revision++;
    return true;
  }
  async deleteSource(id: string) {
    const deleted = this.sources.delete(id);
    if (deleted) this.revision++;
    return deleted;
  }
  async setSourceLastTest(id: string, test: SourceLastTest) {
    const prev = this.sources.get(id);
    if (!prev) return false;
    prev.lastTest = structuredClone(test);
    return true;
  }
}
