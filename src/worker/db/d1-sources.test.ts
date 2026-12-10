/**
 * Sources and learned hashes on the real SQL (migration 0006) through the SQLite adapter.
 */
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { D1Repo } from "./d1-repo.ts";
import { LEARNED_RETENTION_CHUNK, type LearnedEntry } from "./learned-store.ts";
import type { SourceRecord } from "./source-store.ts";
import { adapter, freshDb, type NodeDb } from "./sqlite-test.ts";

const T0 = "2026-12-10T10:00:00.000Z";
const T1 = "2026-12-10T11:00:00.000Z";
const hash = (i: number) => i.toString(16).padStart(40, "0");

let db: NodeDb;
let repo: D1Repo;
beforeEach(() => {
  db = freshDb();
  repo = new D1Repo(adapter(db));
});

function src(over: Partial<SourceRecord> = {}): SourceRecord {
  return {
    id: "s1",
    kind: "torznab",
    name: "Jackett",
    enabled: true,
    position: 0,
    config: { url: "https://j.example/torznab", categories: [2000] },
    secretEnc: "enc",
    keyHint: "abcd",
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

describe("D1 sources", () => {
  it("round-trips, orders by position and updates / deletes", async () => {
    await repo.insertSource(src({ id: "b", position: 2 }));
    await repo.insertSource(src({ id: "a", position: 1, kind: "stremio-addon", config: {} }));
    expect((await repo.listSources()).map((s) => s.id)).toEqual(["a", "b"]);
    expect(await repo.getSource("b")).toEqual({ ...src({ id: "b", position: 2 }), lastTest: null });
    expect(
      await repo.updateSource(
        src({ id: "b", name: "J2", enabled: false, secretEnc: null, keyHint: null, updatedAt: T1 }),
      ),
    ).toBe(true);
    expect(await repo.getSource("b")).toMatchObject({
      name: "J2",
      enabled: false,
      secretEnc: null,
      createdAt: T0,
    });
    expect(await repo.updateSource(src({ id: "zz" }))).toBe(false);
    expect(await repo.deleteSource("a")).toBe(true);
    expect(await repo.deleteSource("a")).toBe(false);
  });

  it("stores the last test apart from edits", async () => {
    await repo.insertSource(src());
    const test = {
      ok: true,
      results: 3,
      withHash: 2,
      latencyMs: 40,
      error: null,
      sample: ["x"],
      at: T1,
    };
    expect(await repo.setSourceLastTest("s1", test)).toBe(true);
    expect(await repo.setSourceLastTest("nope", test)).toBe(false);
    await repo.updateSource(src({ name: "J3", updatedAt: T1 }));
    expect(await repo.getSource("s1")).toMatchObject({ name: "J3", lastTest: test });
  });

  it("skips rows of kinds this build doesn't know, with a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      db.exec(
        `INSERT INTO sources (id, kind, name, config, secret_enc, created_at, updated_at)
         VALUES ('x', 'retired-kind', 'old', '{"url":"https://old.example"}', 'enc-old', '${T0}', '${T0}')`,
      );
      await repo.insertSource(src());
      expect((await repo.listSources()).map((s) => s.id)).toEqual(["s1"]);
      expect(await repo.getSource("x")).toBeNull();
      expect(warn).toHaveBeenCalledWith(
        'sources: skipping source x of unknown kind "retired-kind"',
      );
      // never the config or the secret
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(/old\.example|enc-old/);
    } finally {
      warn.mockRestore();
    }
  });
});

function entry(i: number, over: Partial<LearnedEntry> = {}): LearnedEntry {
  return {
    infoHash: hash(i),
    title: `Breaking.Bad.S01E0${i}.1080p`,
    sizeBytes: null,
    seeders: 5,
    resolution: "1080p",
    source: "webdl",
    codec: "avc",
    group: null,
    origins: ["Jackett"],
    matches: [{ mediaKey: "imdb:tt0903747", season: 1, episode: i }],
    ...over,
  };
}
const FRESH0 = "2026-12-09T10:00:00.000Z";

describe("D1 learned hashes", () => {
  it("upserts in one batch, searches by key / season / episode incl. packs", async () => {
    await repo.learnHashes(
      [
        entry(1),
        entry(2),
        entry(9, {
          title: "Breaking.Bad.S01.1080p",
          matches: [{ mediaKey: "tvdb:81189", season: 1, episode: -1 }],
        }),
      ],
      T0,
      FRESH0,
    );
    const found = await repo.searchLearned({
      mediaKeys: ["imdb:tt0903747", "tvdb:81189"],
      season: 1,
      episodes: [2, -1],
      limit: 10,
    });
    expect(found.map((h) => h.infoHash).sort()).toEqual([hash(2), hash(9)]);
    expect(found[0]).toMatchObject({ origins: ["Jackett"], plays: 0, torboxCachedAt: null });
    expect(await repo.searchLearned({ mediaKeys: [], season: 1, episodes: [1], limit: 5 })).toEqual(
      [],
    );
  });

  it("keeps fresh rows as they are, updates stale ones: max seeders, size kept", async () => {
    await repo.learnHashes([entry(1, { seeders: 5, sizeBytes: 10 })], T0, FRESH0);
    await repo.learnHashes([entry(1, { seeders: 50, sizeBytes: 99 })], T1, FRESH0);
    const get = async () =>
      (
        await repo.searchLearned({
          mediaKeys: ["imdb:tt0903747"],
          season: 1,
          episodes: [1],
          limit: 1,
        })
      )[0];
    expect(await get()).toMatchObject({ seeders: 5, lastSeenAt: T0 });
    await repo.learnHashes([entry(1, { sizeBytes: 99, seeders: null })], T1, T1);
    expect(await get()).toMatchObject({ seeders: 5, sizeBytes: 10, lastSeenAt: T1 });
    await repo.learnHashes(
      [entry(1, { seeders: 50 })],
      "2026-12-11T12:00:00.000Z",
      "2026-12-11T00:00:00.000Z",
    );
    expect(await get()).toMatchObject({ seeders: 50 });
  });

  it("marks cached per provider, counts plays, and forgets old hashes with their matches", async () => {
    await repo.learnHashes([entry(1), entry(2)], T0, FRESH0);
    await repo.markLearnedCached("torbox", [hash(1), hash(7)], T1, FRESH0);
    await repo.recordLearnedPlay(hash(1), T1);
    await repo.recordLearnedPlay(hash(7), T1);
    const all = await repo.searchLearned({
      mediaKeys: ["imdb:tt0903747"],
      season: 1,
      episodes: [1, 2],
      limit: 10,
    });
    expect(all.find((h) => h.infoHash === hash(1))).toMatchObject({
      torboxCachedAt: T1,
      realdebridCachedAt: null,
      plays: 1,
      lastSeenAt: T1,
    });
    expect(await repo.deleteLearnedBefore(T1)).toBe(1);
    expect(
      (
        await repo.searchLearned({
          mediaKeys: ["imdb:tt0903747"],
          season: 1,
          episodes: [1, 2],
          limit: 10,
        })
      ).map((h) => h.infoHash),
    ).toEqual([hash(1)]);
    const orphans = db
      .prepare("SELECT COUNT(*) AS n FROM learned_matches WHERE info_hash = ?")
      .get(hash(2)) as { n: number };
    expect(orphans.n).toBe(0);
  });

  it(`retention deletes in chunks of ${LEARNED_RETENTION_CHUNK}`, async () => {
    const many = Array.from({ length: LEARNED_RETENTION_CHUNK + 3 }, (_, i) =>
      entry(i + 1, { matches: [] }),
    );
    for (let i = 0; i < many.length; i += 500)
      await repo.learnHashes(many.slice(i, i + 500), T0, FRESH0);
    expect(await repo.deleteLearnedBefore(T1)).toBe(LEARNED_RETENTION_CHUNK + 3);
  });
});
