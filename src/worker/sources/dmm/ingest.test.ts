import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { mockFetch, type RecordedRequest } from "../fetch-mock.ts";
import { createSource } from "../registry.ts";
import { movieMeta, movieReq, seriesMeta, seriesReq, signal, spec } from "../source-testing.ts";
import { DMM_REFRESH_MS, importDmm, listRefs, runDmmImport } from "./ingest.ts";
import { hashlistPage } from "./lz-encode.ts";
import { createHashlistLookup, searchKeys } from "./source.ts";
import { migratedDb } from "./sqlite-testing.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const ID = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const C1 = "1".repeat(40);
const C2 = "2".repeat(40);
const LISTS_TREE = "9".repeat(40);
const h = (n: number) => n.toString(16).padStart(40, "0");
const TOKEN = "ghp_secret_token";

interface Repo {
  commit: string;
  /** id → {sha, content, moved?} */
  lists: Record<string, { sha: string; body: string; moved?: boolean }>;
  rawStatus?: Record<string, number>;
}

function github(repo: Repo) {
  return (req: RecordedRequest): Response => {
    const url = req.url;
    if (url.hostname === "api.github.com") {
      if (url.pathname.endsWith("/commits/main")) return new Response(repo.commit);
      const sha = url.pathname.split("/").pop();
      const ids = Object.entries(repo.lists);
      if (sha === repo.commit) {
        const tree = ids.map(([id, l]) => ({
          path: `${id}.html`,
          type: "blob",
          sha: l.moved ? `stub${id}` : l.sha,
        }));
        tree.push({ path: "robots.txt", type: "blob", sha: "x" });
        tree.push({ path: "lists", type: "tree", sha: LISTS_TREE });
        return Response.json({ sha, tree, truncated: false });
      }
      if (sha === LISTS_TREE) {
        const tree = ids
          .filter(([, l]) => l.moved)
          .map(([id, l]) => ({ path: `${id}.txt`, type: "blob", sha: l.sha }));
        return Response.json({ sha, tree, truncated: false });
      }
    }
    if (url.hostname === "raw.githubusercontent.com") {
      const m = /\/([0-9a-f]{40})\/(?:lists\/)?([0-9a-f-]{36})\.(html|txt)$/.exec(url.pathname);
      const list = m ? repo.lists[m[2] as string] : undefined;
      if (m?.[1] !== repo.commit || !list) return new Response("404", { status: 404 });
      const status = repo.rawStatus?.[m[2] as string];
      if (status) return new Response("nope", { status });
      if (list.moved && m[3] === "html") return new Response(hashlistPage(`id=${m[2]}`));
      return new Response(list.body);
    }
    return new Response("unexpected", { status: 500 });
  };
}

const entries = (from: number, to: number, title: (n: number) => string) =>
  Array.from({ length: to - from }, (_, i) => ({
    filename: title(from + i),
    hash: h(from + i),
    bytes: 1000 + from + i,
  }));

function repo(): Repo {
  return {
    commit: C1,
    lists: {
      [ID(1)]: {
        sha: "s1",
        body: hashlistPage(entries(1, 4, (n) => `The.Matrix.1999.1080p.v${n}`)),
      },
      // overlaps list 1 (hash 3) and uses the object shape
      [ID(2)]: {
        sha: "s2",
        body: hashlistPage({
          title: "lib",
          torrents: entries(3, 6, (n) => `Breaking.Bad.S0${n - 2}.1080p`),
        }),
      },
      [ID(3)]: {
        sha: "s3",
        moved: true,
        body: hashlistPage(entries(6, 8, (n) => `The Matrix Reloaded 2003 2160p v${n}`)),
      },
    },
  };
}

describe("listRefs", () => {
  it("uses lists/<id>.txt for moved lists and ignores other files", () => {
    expect(
      listRefs(
        [
          { path: `${ID(2)}.html`, type: "blob", sha: "b" },
          { path: `${ID(1)}.html`, type: "blob", sha: "a" },
          { path: "CNAME", type: "blob", sha: "c" },
          { path: "lists", type: "tree", sha: "t" },
        ],
        [{ path: `${ID(2)}.txt`, type: "blob", sha: "moved" }],
      ),
    ).toEqual([
      { id: ID(1), path: `${ID(1)}.html`, sha: "a" },
      { id: ID(2), path: `lists/${ID(2)}.txt`, sha: "moved" },
    ]);
  });
});

describe("runDmmImport", () => {
  it("imports in bounded, resumable runs and dedupes by hash", async () => {
    const t = await migratedDb();
    const r = repo();
    let now = Date.parse("2026-12-10T00:00:00Z");
    const calls = mockFetch(github(r));
    const run = () =>
      runDmmImport({
        db: t.db,
        fetch: globalThis.fetch,
        now: () => now,
        maxPages: 2,
        githubToken: TOKEN,
      });

    const first = await run();
    expect(first).toMatchObject({
      commit: C1,
      refreshed: true,
      pages: 2,
      entries: 6,
      inserted: 5, // hash 3 is in both lists
      invalid: 0,
      remaining: 1,
      stopped: "page budget",
    });
    const api = calls.filter((c) => c.url.hostname === "api.github.com");
    expect(api).toHaveLength(3); // head commit + root tree + lists tree
    expect(api.every((c) => c.headers.get("authorization") === `Bearer ${TOKEN}`)).toBe(true);
    expect(
      calls
        .filter((c) => c.url.hostname === "raw.githubusercontent.com")
        .map((c) => c.url.pathname),
    ).toEqual([
      `/debridmediamanager/hashlists/${C1}/${ID(1)}.html`,
      `/debridmediamanager/hashlists/${C1}/${ID(2)}.html`,
    ]);

    // next run, inside the refresh window: no GitHub API calls, finishes the moved list
    calls.length = 0;
    now += 60_000;
    const second = await run();
    expect(second).toMatchObject({
      refreshed: false,
      pages: 1,
      inserted: 2,
      remaining: 0,
      stopped: null,
    });
    expect(calls.map((c) => c.url.pathname)).toEqual([
      `/debridmediamanager/hashlists/${C1}/lists/${ID(3)}.txt`,
    ]);

    const rows = t.raw
      .prepare("SELECT hash, title, size, title_key, year FROM dmm_torrents ORDER BY hash")
      .all();
    expect(rows).toHaveLength(7);
    expect(rows[0]).toEqual({
      hash: h(1),
      title: "The.Matrix.1999.1080p.v1",
      size: 1001,
      title_key: "matrix",
      year: 1999,
    });
    expect(rows[3]).toMatchObject({ hash: h(4), title_key: "breakingbad", year: null });

    // nothing to do until the window passes; then only changed / new lists are pending
    calls.length = 0;
    expect(await run()).toMatchObject({ pages: 0, remaining: 0 });
    expect(calls).toHaveLength(0);
    r.commit = C2;
    r.lists[ID(1)] = {
      sha: "s1b",
      body: hashlistPage(entries(1, 3, (n) => `The.Matrix.1999.v${n}`)),
    };
    r.lists[ID(4)] = {
      sha: "s4",
      body: hashlistPage(entries(20, 22, (n) => `Other.Movie.2010.${n}`)),
    };
    now += DMM_REFRESH_MS;
    const third = await run();
    expect(third).toMatchObject({
      commit: C2,
      refreshed: true,
      pages: 2,
      inserted: 2,
      remaining: 0,
    });
    expect(
      calls
        .filter((c) => c.url.hostname === "raw.githubusercontent.com")
        .map((c) => c.url.pathname),
    ).toEqual([
      `/debridmediamanager/hashlists/${C2}/${ID(1)}.html`,
      `/debridmediamanager/hashlists/${C2}/${ID(4)}.html`,
    ]);
  });

  it("stops on the byte budget and on rate limits; skips removed and invalid lists", async () => {
    const t = await migratedDb();
    const r = repo();
    r.lists[ID(2)] = { sha: "s2", body: "<html>not a list</html>" };
    r.rawStatus = { [ID(3)]: 429 };
    mockFetch(github(r));
    const res = await runDmmImport({ db: t.db, fetch: globalThis.fetch, maxBytes: 1 });
    expect(res).toMatchObject({ pages: 1, stopped: "byte budget", remaining: 2 });

    const more = await runDmmImport({ db: t.db, fetch: globalThis.fetch });
    expect(more).toMatchObject({
      pages: 1,
      invalid: 1,
      stopped: "fetch failed (HTTP 429)",
      remaining: 1,
    });

    r.rawStatus = { [ID(3)]: 404 };
    expect(await runDmmImport({ db: t.db, fetch: globalThis.fetch })).toMatchObject({
      pages: 0,
      stopped: null,
      remaining: 0,
    });
  });

  it("a failed first refresh stops without touching D1 data; error has no token", async () => {
    const t = await migratedDb();
    mockFetch(() => new Response("rate limited", { status: 403 }));
    const res = await runDmmImport({ db: t.db, fetch: globalThis.fetch, githubToken: TOKEN });
    expect(res.stopped).toMatch(/^refresh failed: GitHub GET api\.github\.com/);
    expect(res.stopped).not.toContain(TOKEN);
    expect(res.pages).toBe(0);
  });
});

describe("importDmm (the scheduled importer)", () => {
  it("logs a one-line summary of a run", async () => {
    const t = await migratedDb();
    mockFetch(github(repo()));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await importDmm({ db: t.db, fetch: globalThis.fetch, maxPages: 2 });
    expect(log).toHaveBeenCalledWith(
      // lists 1 and 2 share hash 3
      "dmm: 2 lists, 5/6 new hashes, 1 pending, stopped: page budget",
    );
    log.mockRestore();
  });

  it("throws when the first refresh fails, without the token in the message", async () => {
    const t = await migratedDb();
    mockFetch(() => new Response("rate limited", { status: 403 }));
    const err = await importDmm({ db: t.db, fetch: globalThis.fetch, githubToken: TOKEN }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).toMatch(/refresh failed: GitHub/);
    expect(String(err)).not.toContain(TOKEN);
  });
});

describe("dmm source", () => {
  it("finds imported torrents by title key (+ year for movies) through ctx.hashlists", async () => {
    const t = await migratedDb();
    mockFetch(github(repo()));
    await runDmmImport({ db: t.db, fetch: globalThis.fetch });
    const ctx = {
      fetch: () => Promise.reject(new Error("no network")),
      cache: { get: async () => null, put: async () => {} },
      debrid: null,
      learned: null,
      now: Date.now,
      hashlists: createHashlistLookup(t.db),
    };
    const source = createSource(spec("dmm"), ctx);
    const movies = await source.search(movieMeta, movieReq, signal());
    expect(movies.map((r) => r.infoHash ?? "").sort((x, y) => x.localeCompare(y))).toEqual([
      h(1),
      h(2),
      h(3),
    ]);
    expect(movies[0]).toMatchObject({
      origin: "DMM",
      seeders: null,
      magnet: null,
      downloadUrl: null,
    });

    // wrong year: filtered out; alias key finds the sequel
    expect(await source.search({ ...movieMeta, year: 2010 }, movieReq, signal())).toEqual([]);
    const reloaded = await source.search(
      { ...movieMeta, title: "Matrix 2", aliases: ["The Matrix Reloaded"], year: 2003 },
      movieReq,
      signal(),
    );
    expect(reloaded.map((r) => r.infoHash ?? "").sort((x, y) => x.localeCompare(y))).toEqual([
      h(6),
      h(7),
    ]);

    const series = await source.search(seriesMeta, seriesReq, signal());
    // hash 3 was first seen as a Matrix release: the first list to have a hash wins
    expect(series.map((r) => r.infoHash ?? "").sort((x, y) => x.localeCompare(y))).toEqual([
      h(4),
      h(5),
    ]);

    await expect(
      createSource(spec("dmm"), { ...ctx, hashlists: null }).search(movieMeta, movieReq, signal()),
    ).rejects.toThrow("DMM hash lists are not available");
  });

  it("searches a title with the most aliases on a database with D1's limits", async () => {
    const t = await migratedDb();
    mockFetch(github(repo()));
    await runDmmImport({ db: t.db, fetch: globalThis.fetch });
    const aliases = Array.from({ length: 40 }, (_, i) => `Breaking Bad Alias ${i}`);
    const meta = { ...seriesMeta, aliases };
    expect(searchKeys(meta)).toHaveLength(30);
    const found = await createHashlistLookup(t.db).search(meta, seriesReq);
    expect(found.map((r) => r.infoHash ?? "").sort((x, y) => x.localeCompare(y))).toEqual([
      h(4),
      h(5),
    ]);
  });

  it("logs a failing query before passing the error on", async () => {
    const t = await migratedDb();
    const failing = {
      ...t.db,
      batch: () => Promise.reject(new Error("D1_ERROR: too many terms in compound SELECT")),
    };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(createHashlistLookup(failing).search(seriesMeta, seriesReq)).rejects.toThrow(
      "too many terms",
    );
    expect(logged).toHaveBeenCalledWith(
      "dmm: search for tt0903747:2:3 failed: D1_ERROR: too many terms in compound SELECT",
    );
    logged.mockRestore();
  });
});
