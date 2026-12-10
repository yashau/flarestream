/**
 * Learned hash database (tables learned_hashes / learned_matches, migration 0006).
 * Every write is one statement over a JSON array (json_each), so a whole search's worth of
 * hashes costs one D1 query and rows only change when they are new or stale.
 */
import type { DebridProviderId } from "@shared/api.ts";
import { debridModule } from "../debrid/registry.ts";
import type { SqlDatabase } from "./d1-repo.ts";

/** One release as stored; `matches` are the media ids it answered. */
export interface LearnedEntry {
  infoHash: string;
  title: string;
  sizeBytes: number | null;
  seeders: number | null;
  resolution: string | null;
  source: string | null;
  codec: string | null;
  group: string | null;
  origins: string[];
  /** media_key "imdb:tt…", season (-1 movie), episode (-1 movie / season pack) */
  matches: LearnedMatch[];
}

export interface LearnedMatch {
  mediaKey: string;
  season: number;
  episode: number;
}

export interface LearnedHash {
  infoHash: string;
  title: string;
  sizeBytes: number | null;
  seeders: number | null;
  origins: string[];
  lastSeenAt: string;
  torboxCachedAt: string | null;
  realdebridCachedAt: string | null;
  plays: number;
}

export interface LearnedQuery {
  mediaKeys: string[];
  season: number;
  /** episode numbers to accept; -1 = movie / whole-season pack */
  episodes: number[];
  limit: number;
}

export interface LearnedStore {
  /**
   * Upserts hashes and their matches. A hash seen after `freshAfter` is not rewritten
   * (its seeders/origins/last_seen stay), new matches are always added.
   */
  learnHashes(entries: LearnedEntry[], now: string, freshAfter: string): Promise<void>;
  /**
   * sets the provider's cached-at column for these hashes (rows that exist), unless set after
   * `freshAfter`; no-op for a provider whose module records none
   */
  markLearnedCached(
    provider: DebridProviderId,
    hashes: string[],
    now: string,
    freshAfter: string,
  ): Promise<void>;
  /** plays + 1 and last_seen_at = now (no-op for an unknown hash) */
  recordLearnedPlay(infoHash: string, now: string): Promise<void>;
  /** most recently seen first */
  searchLearned(q: LearnedQuery): Promise<LearnedHash[]>;
  /** retention: deletes hashes not seen since `before` (their matches go too); returns count */
  deleteLearnedBefore(before: string): Promise<number>;
}

/** rows deleted per retention statement, and the most statements per run */
export const LEARNED_RETENTION_CHUNK = 2_000;
const LEARNED_RETENTION_MAX_CHUNKS = 40;

/** learned_hashes columns recording when a hash was last seen cached on a service */
export type LearnedCachedColumn = "torbox_cached_at" | "realdebrid_cached_at";

/** LearnedHash field of each column */
export const CACHED_FIELD: Record<LearnedCachedColumn, "torboxCachedAt" | "realdebridCachedAt"> = {
  torbox_cached_at: "torboxCachedAt",
  realdebrid_cached_at: "realdebridCachedAt",
};

/** the service's column (its module's learnedCachedColumn); null: not recorded */
export const cachedColumn = (provider: DebridProviderId): LearnedCachedColumn | null =>
  debridModule(provider).learnedCachedColumn;

interface HashRow {
  info_hash: string;
  title: string;
  size_bytes: number | null;
  seeders: number | null;
  origins: string | null;
  last_seen_at: string;
  torbox_cached_at: string | null;
  realdebrid_cached_at: string | null;
  plays: number;
}

const splitOrigins = (s: string | null) => (s ? s.split(",").filter(Boolean) : []);

function toHash(r: HashRow): LearnedHash {
  return {
    infoHash: r.info_hash,
    title: r.title,
    sizeBytes: r.size_bytes,
    seeders: r.seeders,
    origins: splitOrigins(r.origins),
    lastSeenAt: r.last_seen_at,
    torboxCachedAt: r.torbox_cached_at,
    realdebridCachedAt: r.realdebrid_cached_at,
    plays: r.plays,
  };
}

const j = (field: string) => `json_extract(value, '$.${field}')`;

export class D1LearnedStore implements LearnedStore {
  readonly #db: SqlDatabase;
  constructor(db: SqlDatabase) {
    this.#db = db;
  }

  async learnHashes(entries: LearnedEntry[], now: string, freshAfter: string) {
    if (entries.length === 0) return;
    const hashes = entries.map((e) => ({
      h: e.infoHash,
      t: e.title,
      z: e.sizeBytes,
      s: e.seeders,
      r: e.resolution,
      o: e.source,
      c: e.codec,
      g: e.group,
      n: e.origins.join(","),
    }));
    const matches = entries.flatMap((e) =>
      e.matches.map((m) => ({ k: m.mediaKey, s: m.season, e: m.episode, h: e.infoHash })),
    );
    // "WHERE true": SQLite needs it to tell the ON CONFLICT clause from a join constraint
    const upsert = this.#db
      .prepare(
        `INSERT INTO learned_hashes (info_hash, title, size_bytes, seeders, resolution, source, codec,
           release_group, origins, first_seen_at, last_seen_at)
         SELECT ${j("h")}, ${j("t")}, ${j("z")}, ${j("s")}, ${j("r")}, ${j("o")}, ${j("c")},
           ${j("g")}, ${j("n")}, ?2, ?2
         FROM json_each(?1) WHERE true
         ON CONFLICT (info_hash) DO UPDATE SET
           seeders = coalesce(max(excluded.seeders, learned_hashes.seeders), excluded.seeders,
             learned_hashes.seeders),
           size_bytes = coalesce(learned_hashes.size_bytes, excluded.size_bytes),
           origins = excluded.origins,
           last_seen_at = excluded.last_seen_at
         WHERE learned_hashes.last_seen_at < ?3`,
      )
      .bind(JSON.stringify(hashes), now, freshAfter);
    const link = this.#db
      .prepare(
        `INSERT OR IGNORE INTO learned_matches (media_key, season, episode, info_hash)
         SELECT ${j("k")}, ${j("s")}, ${j("e")}, ${j("h")} FROM json_each(?1)`,
      )
      .bind(JSON.stringify(matches));
    await this.#db.batch(matches.length > 0 ? [upsert, link] : [upsert]);
  }

  async markLearnedCached(
    provider: DebridProviderId,
    hashes: string[],
    now: string,
    freshAfter: string,
  ) {
    const col = cachedColumn(provider);
    if (hashes.length === 0 || !col) return;
    await this.#db
      .prepare(
        `UPDATE learned_hashes SET ${col} = ?2
         WHERE info_hash IN (SELECT value FROM json_each(?1))
           AND (${col} IS NULL OR ${col} < ?3)`,
      )
      .bind(JSON.stringify(hashes), now, freshAfter)
      .run();
  }

  async recordLearnedPlay(infoHash: string, now: string) {
    await this.#db
      .prepare(
        "UPDATE learned_hashes SET plays = plays + 1, last_seen_at = ?2 WHERE info_hash = ?1",
      )
      .bind(infoHash, now)
      .run();
  }

  async searchLearned(q: LearnedQuery) {
    if (q.mediaKeys.length === 0 || q.episodes.length === 0) return [];
    const { results } = await this.#db
      .prepare(
        `SELECT h.info_hash, h.title, h.size_bytes, h.seeders, h.origins, h.last_seen_at,
           h.torbox_cached_at, h.realdebrid_cached_at, h.plays
         FROM learned_hashes h
         WHERE h.info_hash IN (
           SELECT m.info_hash FROM learned_matches m
           WHERE m.media_key IN (SELECT value FROM json_each(?1))
             AND m.season = ?2
             AND m.episode IN (SELECT value FROM json_each(?3)))
         ORDER BY h.last_seen_at DESC, h.info_hash LIMIT ?4`,
      )
      .bind(JSON.stringify(q.mediaKeys), q.season, JSON.stringify(q.episodes), q.limit)
      .all<HashRow>();
    return results.map(toHash);
  }

  async deleteLearnedBefore(before: string) {
    let total = 0;
    for (let i = 0; i < LEARNED_RETENTION_MAX_CHUNKS; i++) {
      // matches first (no reliance on FK cascades), then the hashes themselves
      const [, res] = await this.#db.batch([
        this.#db
          .prepare(
            `DELETE FROM learned_matches WHERE info_hash IN (
               SELECT info_hash FROM learned_hashes WHERE last_seen_at < ?1 ORDER BY info_hash LIMIT ?2)`,
          )
          .bind(before, LEARNED_RETENTION_CHUNK),
        this.#db
          .prepare(
            `DELETE FROM learned_hashes WHERE info_hash IN (
               SELECT info_hash FROM learned_hashes WHERE last_seen_at < ?1 ORDER BY info_hash LIMIT ?2)`,
          )
          .bind(before, LEARNED_RETENTION_CHUNK),
      ]);
      const changes = res?.meta.changes ?? 0;
      total += changes;
      if (changes < LEARNED_RETENTION_CHUNK) break;
    }
    return total;
  }
}

/** Same semantics in memory (tests). */
export class MemoryLearnedStore implements LearnedStore {
  hashes = new Map<string, LearnedHash & { firstSeenAt: string }>();
  matches = new Set<string>();
  /** learnHashes calls (tests check the write cost) */
  writes = 0;

  async learnHashes(entries: LearnedEntry[], now: string, freshAfter: string) {
    if (entries.length === 0) return;
    this.writes++;
    for (const e of entries) {
      const prev = this.hashes.get(e.infoHash);
      if (!prev) {
        this.hashes.set(e.infoHash, {
          infoHash: e.infoHash,
          title: e.title,
          sizeBytes: e.sizeBytes,
          seeders: e.seeders,
          origins: e.origins,
          lastSeenAt: now,
          firstSeenAt: now,
          torboxCachedAt: null,
          realdebridCachedAt: null,
          plays: 0,
        });
      } else if (prev.lastSeenAt < freshAfter) {
        prev.seeders =
          prev.seeders === null || e.seeders === null
            ? (e.seeders ?? prev.seeders)
            : Math.max(prev.seeders, e.seeders);
        prev.sizeBytes = prev.sizeBytes ?? e.sizeBytes;
        prev.origins = e.origins;
        prev.lastSeenAt = now;
      }
      for (const m of e.matches) {
        this.matches.add(JSON.stringify([m.mediaKey, m.season, m.episode, e.infoHash]));
      }
    }
  }
  async markLearnedCached(
    provider: DebridProviderId,
    hashes: string[],
    now: string,
    freshAfter: string,
  ) {
    const col = cachedColumn(provider);
    if (!col) return;
    const key = CACHED_FIELD[col];
    for (const h of hashes) {
      const row = this.hashes.get(h);
      if (!row) continue;
      if (row[key] === null || (row[key] ?? "") < freshAfter) row[key] = now;
    }
  }
  async recordLearnedPlay(infoHash: string, now: string) {
    const row = this.hashes.get(infoHash);
    if (!row) return;
    row.plays++;
    row.lastSeenAt = now;
  }
  async searchLearned(q: LearnedQuery) {
    const found = new Set<string>();
    for (const raw of this.matches) {
      const [k, s, e, h] = JSON.parse(raw) as [string, number, number, string];
      if (q.mediaKeys.includes(k) && s === q.season && q.episodes.includes(e)) found.add(h);
    }
    return [...found]
      .map((h) => this.hashes.get(h))
      .filter((h): h is LearnedHash & { firstSeenAt: string } => h !== undefined)
      .sort(
        (a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt) || a.infoHash.localeCompare(b.infoHash),
      )
      .slice(0, q.limit)
      .map(({ firstSeenAt: _first, ...h }) => ({ ...h }));
  }
  async deleteLearnedBefore(before: string) {
    let n = 0;
    for (const [h, row] of this.hashes) {
      if (row.lastSeenAt >= before) continue;
      this.hashes.delete(h);
      n++;
      for (const m of this.matches) if (m.endsWith(`,"${h}"]`)) this.matches.delete(m);
    }
    return n;
  }
}
