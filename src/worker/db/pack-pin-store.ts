/**
 * The series pack each addon last played, per show (table pack_pins, migration 0011).
 * D1 rather than KV: a pin written by a play must be visible to the very next stream request
 * (KV may take up to a minute to show a write everywhere, and every write spends the daily
 * KV quota); plays already write to D1, and the daily retention clears old rows.
 */
import type { SqlDatabase } from "./d1-repo.ts";

export interface PackPinStore {
  /** remembers `hash` as the pack this addon last played for the show; null clears it */
  setPackPin(addonId: string, titleId: string, hash: string | null, at: string): Promise<void>;
  /** the pinned pack's hash when it was played at or after `since`, else null */
  packPin(addonId: string, titleId: string, since: string): Promise<string | null>;
  /** retention: deletes pins played before `before`; returns how many were deleted */
  deletePackPinsBefore(before: string): Promise<number>;
}

export class D1PackPinStore implements PackPinStore {
  readonly #db: SqlDatabase;
  constructor(db: SqlDatabase) {
    this.#db = db;
  }

  async setPackPin(addonId: string, titleId: string, hash: string | null, at: string) {
    if (hash === null) {
      await this.#db
        .prepare("DELETE FROM pack_pins WHERE addon_id = ?1 AND title_id = ?2")
        .bind(addonId, titleId)
        .run();
      return;
    }
    await this.#db
      .prepare(
        `INSERT INTO pack_pins (addon_id, title_id, hash, at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (addon_id, title_id) DO UPDATE SET hash = excluded.hash, at = excluded.at`,
      )
      .bind(addonId, titleId, hash.toLowerCase(), at)
      .run();
  }

  async packPin(addonId: string, titleId: string, since: string) {
    const row = await this.#db
      .prepare("SELECT hash FROM pack_pins WHERE addon_id = ?1 AND title_id = ?2 AND at >= ?3")
      .bind(addonId, titleId, since)
      .first<{ hash: string }>();
    return row?.hash ?? null;
  }

  async deletePackPinsBefore(before: string) {
    const res = await this.#db.prepare("DELETE FROM pack_pins WHERE at < ?1").bind(before).run();
    return res.meta.changes;
  }

  /** with the addon (also where foreign keys are off) */
  async deleteAddonPins(addonId: string) {
    await this.#db.prepare("DELETE FROM pack_pins WHERE addon_id = ?1").bind(addonId).run();
  }
}

export class MemoryPackPinStore implements PackPinStore {
  /** `${addonId}|${titleId}` -> pin */
  readonly pins = new Map<string, { hash: string; at: string }>();

  async setPackPin(addonId: string, titleId: string, hash: string | null, at: string) {
    const key = `${addonId}|${titleId}`;
    if (hash === null) this.pins.delete(key);
    else this.pins.set(key, { hash: hash.toLowerCase(), at });
  }

  async packPin(addonId: string, titleId: string, since: string) {
    const pin = this.pins.get(`${addonId}|${titleId}`);
    return pin && pin.at >= since ? pin.hash : null;
  }

  async deletePackPinsBefore(before: string) {
    let deleted = 0;
    for (const [key, pin] of this.pins) {
      if (pin.at < before) {
        this.pins.delete(key);
        deleted += 1;
      }
    }
    return deleted;
  }

  deleteAddonPins(addonId: string) {
    for (const key of this.pins.keys()) if (key.startsWith(`${addonId}|`)) this.pins.delete(key);
  }
}
