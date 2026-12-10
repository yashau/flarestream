/**
 * The stream-list cache end to end: formatting changes apply to cached lists, settings
 * changes miss them, and a new upload shows within the title's freshness bound.
 */
import { describe, expect, it } from "vite-plus/test";
import type { SourceResult, StremioStream } from "../core/types.ts";
import { formatStream } from "../engine/format.ts";
import { encryptSecret } from "../lib/crypto.ts";
import { FRESHNESS, visibilityBoundS } from "../freshness.ts";
import {
  fakeEngine,
  harness,
  indexerSource,
  SAMPLE_META,
  seedAddon,
  sourceResult,
  T0,
  TEST_ENCRYPTION_KEY,
  TEST_ORIGIN,
} from "./test-fakes.ts";

const O = TEST_ORIGIN;
const PATH = (token: string) => `/u/${token}/stream/series/tt0903747:1:2.json`;
const HASH_C = "c".repeat(40);
const HASH_D = "d".repeat(40);
const HASH_E = "e".repeat(40);

type Body = { streams: StremioStream[]; cacheMaxAge: number };
async function get(h: ReturnType<typeof harness>, token: string) {
  const res = await h.call(PATH(token), {}, O);
  return { res, body: (await res.json()) as Body };
}
const titles = (b: Body) => b.streams.map((s) => s.description).sort();

/**
 * Replaces the configured indexer with one that caches its answers like the real sources
 * (a `results` entry in the source cache) and answers from `indexed`.
 */
function cachingIndexer(h: ReturnType<typeof harness>, indexed: SourceResult[]) {
  const original = h.integ.factories.createSource.bind(h.integ.factories);
  const counts = { fetches: 0 };
  h.integ.factories.createSource = (spec, ctx) =>
    spec.kind !== "torznab"
      ? original(spec, ctx)
      : {
          id: spec.id,
          async search() {
            const hit = await ctx.cache.get<SourceResult[]>("answer", { results: true });
            if (hit) return hit;
            counts.fetches++;
            const answer = [...indexed];
            await ctx.cache.put("answer", answer, 3600);
            return answer;
          },
        };
  return counts;
}

describe("stream cache: formatting is applied when serving", () => {
  it("a list cached under an old formatter is served with the new one, without a search", async () => {
    let group = "flarestream|old";
    const engine = {
      ...fakeEngine,
      formatStream: ((c, ctx) => ({
        ...fakeEngine.formatStream(c, ctx),
        behaviorHints: { bingeGroup: group },
      })) satisfies typeof fakeEngine.formatStream,
    };
    const h = harness({ deps: { engine } });
    const addon = await seedAddon(h.repo);
    const before = await get(h, addon.token);
    expect(before.body.streams[0]?.behaviorHints?.bingeGroup).toBe("flarestream|old");

    // the formatter changes over the same cached pool (an isolate of other code, same cache scope)
    group = "flarestream|new";
    h.newIsolate();
    h.setNow(T0 + 60_000);
    const after = await get(h, addon.token);
    expect(after.body.streams.map((s) => s.behaviorHints?.bingeGroup)).toEqual(
      before.body.streams.map(() => "flarestream|new"),
    );
    expect(h.integ.search).toHaveBeenCalledTimes(1);
  });

  it("keeps the selected file's videoHash through the cached pool", async () => {
    const engine = {
      ...fakeEngine,
      formatStream: ((c, ctx) => ({
        ...fakeEngine.formatStream(c, ctx),
        behaviorHints: c.file?.videoHash ? { videoHash: c.file.videoHash } : {},
      })) satisfies typeof fakeEngine.formatStream,
    };
    const h = harness({ deps: { engine } });
    h.integ.availability.mockImplementation(
      async (hashes: string[]) =>
        new Map(
          hashes.map((hash) => [
            hash,
            {
              cached: true,
              files: [{ id: "7", name: "ep2.mkv", sizeBytes: 5, videoHash: "8e245d9679d31e12" }],
            },
          ]),
        ),
    );
    const addon = await seedAddon(h.repo);
    const hashes = (b: Body) => b.streams.map((s) => s.behaviorHints?.videoHash);
    const first = await get(h, addon.token);
    expect(hashes(first.body)).toEqual(first.body.streams.map(() => "8e245d9679d31e12"));
    h.newIsolate();
    h.setNow(T0 + 60_000);
    const cached = await get(h, addon.token);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
    expect(hashes(cached.body)).toEqual(hashes(first.body));
  });

  it("the addon's name and token only shape formatting: renaming re-searches nothing", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await get(h, addon.token);
    await h.repo.updateAddon({ ...addon, name: "Family" });
    const { body } = await get(h, addon.token);
    expect(body.streams[0]?.name).toContain("Family");
    expect(h.integ.search).toHaveBeenCalledTimes(1);
  });

  it("a new stream style applies to the cached pool at once, without a search", async () => {
    const h = harness({ deps: { engine: { ...fakeEngine, formatStream } } });
    const addon = await seedAddon(h.repo);
    const before = await get(h, addon.token);
    expect(before.body.streams[0]?.name).toMatch(/^\[.+\] /);
    await h.repo.updateAddon({
      ...addon,
      filters: { ...addon.filters, format: { style: "custom", name: "{addon} {resolution}" } },
    });
    const after = await get(h, addon.token);
    expect(after.body.streams).toHaveLength(before.body.streams.length);
    for (const s of after.body.streams) expect(s.name).toMatch(/^\S.* \d{3,4}p$/);
    expect(after.body.streams[0]?.name.startsWith(addon.name)).toBe(true);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
  });

  it("maxResults applies to the cached pool; it doesn't start a search", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    expect((await get(h, addon.token)).body.streams).toHaveLength(2);
    await h.repo.updateAddon({ ...addon, filters: { ...addon.filters, maxResults: 1 } });
    expect((await get(h, addon.token)).body.streams).toHaveLength(1);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
  });
});

describe("stream cache: settings changes never serve an old list", () => {
  it("a source's config, a new source and a removed source each search again", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await get(h, addon.token);
    const at = (ms: number) => new Date(T0 + ms).toISOString();

    h.setNow(T0 + 1_000);
    await h.repo.updateSource({
      ...indexerSource(),
      config: { url: "https://other-indexer.example.com/torznab" },
      updatedAt: at(1_000),
    });
    await get(h, addon.token);
    expect(h.integ.search).toHaveBeenCalledTimes(2);

    h.setNow(T0 + 2_000);
    await h.repo.insertSource({
      ...indexerSource(),
      id: "src-2",
      name: "Second",
      createdAt: at(2_000),
      updatedAt: at(2_000),
    });
    await get(h, addon.token);
    // two sources now: each searched once more
    expect(h.integ.search).toHaveBeenCalledTimes(4);

    h.setNow(T0 + 3_000);
    await h.repo.deleteSource(indexerSource().id);
    await get(h, addon.token);
    expect(h.integ.search).toHaveBeenCalledTimes(5);
    // unchanged settings: served from the cache
    await get(h, addon.token);
    expect(h.integ.search).toHaveBeenCalledTimes(5);
  });

  it("switching a source off searches again", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await get(h, addon.token);
    await h.repo.updateSource({
      ...indexerSource(),
      enabled: false,
      updatedAt: new Date(T0 + 1).toISOString(),
    });
    await get(h, addon.token);
    // searched again (meta resolved for the new search) without the switched-off indexer
    expect(h.integ.resolveMeta).toHaveBeenCalledTimes(2);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
  });

  it("a new debrid key or another account searches again", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await get(h, addon.token);
    const account = h.repo.accounts.get("acc1");
    if (!account) throw new Error("no account");
    const apiKeyEnc = await encryptSecret("tb-other-key-0002", TEST_ENCRYPTION_KEY);
    await h.repo.updateAccount({ ...account, apiKeyEnc });
    await get(h, addon.token);
    expect(h.integ.search).toHaveBeenCalledTimes(2);
    expect(h.integ.debridKeys.at(-1)).toBe("tb-other-key-0002");
  });

  it("a filter change searches again", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await get(h, addon.token);
    await h.repo.updateAddon({
      ...addon,
      filters: { ...addon.filters, cachedOnly: !addon.filters.cachedOnly },
    });
    await get(h, addon.token);
    expect(h.integ.search).toHaveBeenCalledTimes(2);
  });
});

describe("stream cache: a new upload shows within the title's bound", () => {
  const first = sourceResult("Breaking.Bad.S01E02.1080p.WEB-DL", HASH_C);
  const fresh = sourceResult("Breaking.Bad.S01E02.2160p.WEB-DL.NEW", HASH_D);

  it("hot title (an episode aired this week): within ~2 minutes", async () => {
    const h = harness();
    h.integ.resolveMeta.mockResolvedValue({ ...SAMPLE_META, lastAirDate: "2026-12-08" });
    const indexed = [first];
    const source = cachingIndexer(h, indexed);
    const addon = await seedAddon(h.repo);
    const t0 = await get(h, addon.token);
    expect(titles(t0.body)).toEqual([first.title]);
    expect(t0.res.headers.get("Cache-Control")).toBe(
      `private, max-age=${FRESHNESS.hot.clientMaxAgeS}, stale-if-error=86400`,
    );

    // the release reaches the source 90 s later; the person asks again at 2.5 minutes
    indexed.push(fresh);
    h.setNow(T0 + 150_000);
    expect(titles((await get(h, addon.token)).body)).toEqual([first.title, fresh.title].sort());
    expect(source.fetches).toBe(2);
    expect(visibilityBoundS(FRESHNESS.hot)).toBeLessThanOrEqual(120);
  });

  it("any other title: within its bound (15 minutes), cached in between", async () => {
    const h = harness();
    const indexed = [first];
    const source = cachingIndexer(h, indexed);
    const addon = await seedAddon(h.repo);
    await get(h, addon.token);
    indexed.push(fresh);
    // 2.5 minutes: the cached list, no search
    h.setNow(T0 + 150_000);
    expect(titles((await get(h, addon.token)).body)).toEqual([first.title]);
    expect(source.fetches).toBe(1);
    // past the list's must-refresh age: searched again, and the source asked again too
    h.setNow(T0 + FRESHNESS.cold.mustRefreshAfterS * 1000);
    expect(titles((await get(h, addon.token)).body)).toEqual([first.title, fresh.title].sort());
    expect(source.fetches).toBe(2);
    expect(visibilityBoundS(FRESHNESS.cold)).toBeLessThanOrEqual(15 * 60);
  });

  it("a refresh during which a source fails still adds what the others found", async () => {
    const h = harness();
    const original = h.integ.factories.createSource.bind(h.integ.factories);
    let bFails = false;
    const aResults = [sourceResult("Breaking.Bad.S01E02.1080p.WEB-DL.A", HASH_C)];
    h.integ.factories.createSource = (spec, ctx) =>
      spec.id === "src-b"
        ? {
            id: spec.id,
            search: async () => {
              if (bFails) throw new Error("timeout");
              return [sourceResult("Breaking.Bad.S01E02.720p.WEB-DL.B", HASH_D)];
            },
          }
        : spec.kind === "torznab"
          ? { id: spec.id, search: async () => [...aResults] }
          : original(spec, ctx);
    await h.repo.insertSource({ ...indexerSource(), id: "src-b", name: "B" });
    const addon = await seedAddon(h.repo);
    await get(h, addon.token);

    aResults.push(sourceResult("Breaking.Bad.S01E02.2160p.WEB-DL.NEW", HASH_E));
    bFails = true;
    h.setNow(T0 + FRESHNESS.cold.mustRefreshAfterS * 1000);
    const { body } = await get(h, addon.token);
    expect(titles(body)).toEqual(
      [
        "Breaking.Bad.S01E02.1080p.WEB-DL.A",
        "Breaking.Bad.S01E02.720p.WEB-DL.B",
        "Breaking.Bad.S01E02.2160p.WEB-DL.NEW",
      ].sort(),
    );
    expect(h.repo.events.some((e) => e.kind === "error" && e.detail?.includes("timeout"))).toBe(
      true,
    );
  });
});

describe("stream cache: hot-path cost", () => {
  it("a cached list costs one KV read and no KV write or search", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await get(h, addon.token);
    const reads = h.env.kv.gets;
    const writes = h.env.kv.puts;
    h.setNow(T0 + 60_000);
    await get(h, addon.token);
    expect(h.env.kv.gets - reads).toBe(1);
    expect(h.env.kv.puts - writes).toBe(0);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
  });
});
