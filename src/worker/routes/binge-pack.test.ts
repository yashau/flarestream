/**
 * End to end through the stream and play routes: a person plays S01E01 from a season pack,
 * then asks for S01E02. The pack must be in the list (with the same bingeGroup, so Stremio /
 * Nuvio autoplay-next picks it, and its S01E02 file) even when the addon's result limits or
 * the pipeline's own caps would cut it; the addon's filters still win.
 */
import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import type { Availability, MediaRequest, SourceResult, StremioStream } from "../core/types.ts";
import { engine } from "../engine/index.ts";
import { hashDigest } from "../engine/format.ts";
import { checkBudget } from "../check-select.ts";
import { createSource } from "../sources/registry.ts";
import { harness, seedAddon, TEST_ORIGIN } from "./test-fakes.ts";

const PACK = "9".repeat(40);
const PACK_TITLE = "Breaking.Bad.S01.720p.WEB-DL.x264-PACKGRP";
const PACK_GROUP = `flarestream|pack|${hashDigest(PACK)}`;
const packFile = (e: number) => `${PACK_TITLE}/Breaking.Bad.S01E0${e}.720p.WEB-DL.x264-PACKGRP.mkv`;
const GB = 1024 ** 3;

/** single-episode 1080p releases of an episode (they all outrank the 720p pack) */
function singles(episode: number, count: number): SourceResult[] {
  return Array.from({ length: count }, (_, i) => ({
    infoHash: (episode * 1000 + i).toString(16).padStart(40, "0"),
    title: `Breaking.Bad.S01E0${episode}.1080p.WEB-DL.x264-GRP${i}`,
    sizeBytes: (2 + i / 100) * GB,
    seeders: 50,
    origin: "idx",
    magnet: null,
    downloadUrl: null,
  }));
}

/** the same at 720p, the pack's own resolution (they still outrank it: larger per episode) */
const singles720 = (episode: number, count: number): SourceResult[] =>
  singles(episode, count).map((r) => ({ ...r, title: r.title.replace("1080p", "720p") }));

const packResult: SourceResult = {
  infoHash: PACK,
  title: PACK_TITLE,
  sizeBytes: 12 * GB,
  seeders: 5,
  origin: "idx",
  magnet: null,
  downloadUrl: null,
};

/** how many singles the indexer returns per episode */
type Counts = Record<number, number>;

interface PackShape {
  title: string;
  /** file of episode 1–3 (ids "1"–"3") */
  file: (episode: number) => string;
  /** more files in the torrent (ids from "10") */
  more?: string[];
}
const SCENE_PACK: PackShape = { title: PACK_TITLE, file: packFile };

async function setup(
  filters: Partial<FilterProfile>,
  counts: Counts,
  extra: SourceResult[] = [],
  pack: PackShape = SCENE_PACK,
) {
  const h = harness({ deps: { engine } });
  const f = h.integ.factories;
  /** indexer searches run (a cached list runs none) */
  const searches = { count: 0 };
  f.createSource = (spec, ctx) =>
    spec.kind === "learned"
      ? createSource(spec, ctx)
      : spec.kind === "debrid-library"
        ? { id: spec.id, search: async () => [] }
        : {
            id: spec.id,
            search: async (_meta, req: MediaRequest) => {
              searches.count += 1;
              return [
                ...singles(req.episode ?? 0, counts[req.episode ?? 0] ?? 0),
                ...extra.filter((r) => r.title.includes(`S01E0${req.episode ?? 0}.`)),
                { ...packResult, title: pack.title },
              ];
            },
          };
  h.integ.availability.mockImplementation(
    async (hashes) =>
      new Map<string, Availability>(
        hashes.map((x) => [
          x,
          x === PACK
            ? {
                cached: true,
                files: [
                  ...[1, 2, 3].map((e) => ({
                    id: String(e),
                    name: pack.file(e),
                    sizeBytes: 4 * GB,
                  })),
                  ...(pack.more ?? []).map((name, i) => ({
                    id: String(10 + i),
                    name,
                    sizeBytes: 2 * GB,
                  })),
                ],
              }
            : { cached: true },
        ]),
      ),
  );
  const addon = await seedAddon(h.repo, {
    filters: { ...DEFAULT_FILTERS, cachedOnly: false, preferredLanguages: [], ...filters },
  });
  const streams = async (episode: number, season = 1) => {
    const res = await h.call(
      `/u/${addon.token}/stream/series/tt0903747:${season}:${episode}.json`,
      {},
      TEST_ORIGIN,
    );
    return ((await res.json()) as { streams: StremioStream[] }).streams;
  };
  /** plays a stream the way the player does: GET its URL */
  const play = async (s: StremioStream) => {
    h.integ.resolve.mockResolvedValueOnce({
      status: "ok",
      url: "https://cdn.debrid.example/file.mkv",
      filename: s.behaviorHints?.filename ?? null,
    });
    const res = await h.call(s.url.slice(TEST_ORIGIN.length), {}, TEST_ORIGIN);
    expect(res.status).toBe(307);
  };
  return { h, addon, streams, play, searches };
}

const hashOf = (s: StremioStream | undefined) => s?.url.split("/play/")[1]?.slice(0, 40);
const packOf = (list: StremioStream[]) => list.find((s) => hashOf(s) === PACK);
/**
 * What Stremio / Nuvio autoplay-next does: the first stream of the next episode whose
 * bingeGroup equals the one just played (exact match).
 */
const autoplayNext = (next: StremioStream[], played: StremioStream) =>
  next.find((s) => s.behaviorHints?.bingeGroup === played.behaviorHints?.bingeGroup);

/** the pack's own release team also put out E02 alone, bigger per episode than the pack */
const SAME_GROUP_E02: SourceResult = {
  infoHash: "8".repeat(40),
  title: "Breaking.Bad.S01E02.720p.WEB-DL.x264-PACKGRP",
  sizeBytes: 6 * GB,
  seeders: 80,
  origin: "idx",
  magnet: null,
  downloadUrl: null,
};

describe("next episode from the pack the person chose", () => {
  it("play S01E01 from a pack, then S01E02 lists that pack (same bingeGroup, its E02 file)", async () => {
    const { h, addon, streams, play } = await setup(
      { maxResults: 3, maxPerResolution: 0 },
      {
        1: 1,
        2: 5,
      },
    );

    const e01 = await streams(1);
    const pack1 = packOf(e01);
    expect(pack1?.behaviorHints?.bingeGroup).toBe(PACK_GROUP);
    expect(pack1?.url).toContain("f=1");

    // before any play the three 1080p singles fill S01E02's list: the pack is cut
    const before = await streams(2);
    expect(before).toHaveLength(3);
    expect(packOf(before)).toBeUndefined();

    await play(pack1 as StremioStream);
    expect(await h.repo.packPin(addon.id, "tt0903747", "2000-01-01T00:00:00.000Z")).toBe(PACK);

    // the same (cached) list now carries the pack, after the ranked results (same tier)
    const after = await streams(2);
    expect(after.map(hashOf)).toEqual([...before.map(hashOf), PACK]);
    const pack2 = packOf(after);
    expect(pack2?.behaviorHints?.bingeGroup).toBe(PACK_GROUP);
    expect(pack2?.behaviorHints?.bingeGroup).toBe(pack1?.behaviorHints?.bingeGroup);
    expect(pack2?.url).toContain("s=1&e=2&f=2");
    expect(pack2?.description.split("\n")[0]).toBe(
      "Breaking.Bad.S01E02.720p.WEB-DL.x264-PACKGRP.mkv",
    );
    expect(pack2?.behaviorHints?.filename).toBe("Breaking.Bad.S01E02.720p.WEB-DL.x264-PACKGRP.mkv");
    // the singles binge on their own release team, never on the pack
    for (const s of after.slice(0, 3)) {
      expect(s.behaviorHints?.bingeGroup).toMatch(/^flarestream\|1080p\|webdl\|sdr\|avc\|grp\d$/);
    }

    // playing E02 from it asks the debrid service for the E02 file of the same torrent
    await play(pack2 as StremioStream);
    expect(h.integ.resolve).toHaveBeenLastCalledWith(
      expect.objectContaining({ infoHash: PACK, season: 1, episode: 2, fileId: "2" }),
    );
  });

  it("the pack outweighs a higher-ranked single from the pack's own release group", async () => {
    // one 720p allowed: the pack team's own E02 single takes the 720p slot above the pack
    const { streams, play } = await setup({ maxResults: 10, maxPerResolution: 1 }, { 1: 0, 2: 1 }, [
      SAME_GROUP_E02,
    ]);
    const pack1 = packOf(await streams(1)) as StremioStream;
    await play(pack1);
    const list = await streams(2);
    const single = list.find((s) => hashOf(s) === SAME_GROUP_E02.infoHash);
    // it ranks above the pack and shares its release group, but not its bingeGroup
    expect(list.map(hashOf)).toEqual([hashOf(list[0]), SAME_GROUP_E02.infoHash, PACK]);
    expect(single?.behaviorHints?.bingeGroup).toBe("flarestream|720p|webdl|sdr|avc|packgrp");
    // no other stream carries the pack's group, so autoplay-next lands on the pack
    expect(list.filter((s) => s.behaviorHints?.bingeGroup === PACK_GROUP)).toHaveLength(1);
    expect(hashOf(autoplayNext(list, pack1))).toBe(PACK);
  });

  it("keeps the pack past the pipeline's cache-check budget and pool caps", async () => {
    // more 720p singles than one cache-check request holds: the pack's own resolution is full
    const many = checkBudget("torbox") + 20;
    const { streams, play } = await setup({ maxResults: 5, maxPerResolution: 0 }, { 1: 0 }, [
      ...singles720(2, many),
      ...singles720(3, many),
    ]);
    // without a pin the budget drops the lowest-ranked pack
    expect(packOf(await streams(2))).toBeUndefined();
    await play(packOf(await streams(1)) as StremioStream);
    // a fresh search (S01E03, not cached) keeps it through every cap
    const e03 = await streams(3);
    expect(e03).toHaveLength(6);
    expect(packOf(e03)?.behaviorHints?.bingeGroup).toBe(PACK_GROUP);
    expect(packOf(e03)?.url).toContain("f=3");
  });

  it("recomputes a list cached before the play that cut the pinned pack, once", async () => {
    const many = checkBudget("torbox") + 20;
    const { streams, play, searches } = await setup(
      { maxResults: 5, maxPerResolution: 0 },
      { 1: 0 },
      singles720(2, many),
    );
    // S01E02's list is cached while no pack is pinned: the caps cut the pack
    expect(packOf(await streams(2))).toBeUndefined();
    expect(packOf(await streams(2))).toBeUndefined();
    const before = searches.count;
    await play(packOf(await streams(1)) as StremioStream);
    const afterPlay = searches.count;
    expect(afterPlay).toBe(before + 1);
    // the cached list lacks the pack the person now plays from: searched again, with the pin
    const e02 = await streams(2);
    expect(packOf(e02)?.behaviorHints?.bingeGroup).toBe(PACK_GROUP);
    expect(packOf(e02)?.url).toContain("f=2");
    expect(searches.count).toBe(afterPlay + 1);
    // ... and that result is cached: no further search
    expect(packOf(await streams(2))).toBeDefined();
    expect(searches.count).toBe(afterPlay + 1);
  });

  it("does not search again for a pinned pack the filters hide", async () => {
    const { h, addon, streams, play, searches } = await setup(
      { maxResults: 3, maxPerResolution: 0 },
      { 1: 0, 2: 1 },
    );
    await play(packOf(await streams(1)) as StremioStream);
    const rec = h.repo.addons.get(addon.id);
    if (!rec) throw new Error("addon missing");
    // 720p excluded: the pack is filtered out of every list computed with the pin
    h.repo.addons.set(addon.id, {
      ...rec,
      filters: { ...rec.filters, resolutions: ["2160p", "1080p"] },
    });
    expect(packOf(await streams(2))).toBeUndefined();
    const n = searches.count;
    expect(packOf(await streams(2))).toBeUndefined();
    expect(searches.count).toBe(n);
  });

  it("season 0: a special from a complete pack, and the next special from the same pack", async () => {
    const pack: PackShape = {
      title: "Breaking Bad Complete 1080p WEB",
      file: (e) => `Breaking Bad/Season 1/EP0${e}.mkv`,
      more: [
        "Breaking Bad/Specials/Breaking Bad - SP01.mkv",
        "Breaking Bad/Specials/Breaking Bad - SP02.mkv",
        "Breaking Bad/Breaking Bad - NCOP01.mkv",
      ],
    };
    const { h, streams, play } = await setup({ maxResults: 1, maxPerResolution: 0 }, {}, [], pack);
    const sp1 = packOf(await streams(1, 0));
    expect(sp1?.url).toContain("s=0&e=1&f=10");
    expect(sp1?.description.split("\n")[0]).toBe("Breaking Bad - SP01.mkv");
    expect(sp1?.behaviorHints?.bingeGroup).toBe(PACK_GROUP);
    await play(sp1 as StremioStream);
    const sp2 = autoplayNext(await streams(2, 0), sp1 as StremioStream);
    expect(hashOf(sp2)).toBe(PACK);
    expect(sp2?.url).toContain("s=0&e=2&f=11");
    await play(sp2 as StremioStream);
    expect(h.integ.resolve).toHaveBeenLastCalledWith(
      expect.objectContaining({ infoHash: PACK, season: 0, episode: 2, fileId: "11" }),
    );
  });

  it("never brings back a pack the addon's filters hide", async () => {
    const { h, addon, streams, play } = await setup(
      { maxResults: 3, maxPerResolution: 0 },
      { 1: 0, 2: 1 },
    );
    await play(packOf(await streams(1)) as StremioStream);
    // the person (or the admin) now excludes 720p
    const rec = h.repo.addons.get(addon.id);
    if (!rec) throw new Error("addon missing");
    h.repo.addons.set(addon.id, {
      ...rec,
      filters: { ...rec.filters, resolutions: ["2160p", "1080p"] },
    });
    const list = await streams(2);
    expect(list).toHaveLength(1);
    expect(packOf(list)).toBeUndefined();
  });

  it("a single-episode play clears the pin; errors leave it", async () => {
    const { h, addon, streams, play } = await setup(
      { maxResults: 1, maxPerResolution: 0 },
      { 1: 0, 2: 2, 3: 2 },
    );
    await play(packOf(await streams(1)) as StremioStream);
    const pin = () => h.repo.packPin(addon.id, "tt0903747", "2000-01-01T00:00:00.000Z");
    expect(await pin()).toBe(PACK);

    // a failed play of a single changes nothing
    const e02 = await streams(2);
    expect(e02.map(hashOf)).toEqual([hashOf(e02[0]), PACK]);
    h.integ.resolve.mockResolvedValueOnce({ status: "error", message: "dead", code: "failed" });
    await h.call((e02[0] as StremioStream).url.slice(TEST_ORIGIN.length), {}, TEST_ORIGIN);
    expect(await pin()).toBe(PACK);

    // playing a single-episode release: the person left the pack
    const e03 = await streams(3);
    await play(e03[0] as StremioStream);
    expect(await pin()).toBeNull();
    expect(packOf(await streams(3))).toBeUndefined();
  });

  it.each<[string, PackShape]>([
    [
      "fansub batch, absolute numbers",
      {
        title: "[Kaz] Breaking Bad (01-07) [1080p]",
        file: (e) => `[Kaz] Breaking Bad (01-07) [1080p]/[Kaz] Breaking Bad - 0${e} [1080p].mkv`,
      },
    ],
    [
      "bare batch range, versioned files",
      {
        title: "[Kaz] Breaking Bad 01-07 [1080p]",
        file: (e) => `Breaking Bad/[Kaz] Breaking Bad - 0${e}v2 [1080p].mkv`,
      },
    ],
    [
      "complete, season folders, EPxx files",
      {
        title: "Breaking Bad Complete 1080p WEB",
        file: (e) => `Breaking Bad/Season 1/EP0${e}.mkv`,
      },
    ],
  ])("%s: the next episode comes from the pack, with its own file", async (_name, pack) => {
    const { h, streams, play } = await setup(
      { maxResults: 1, maxPerResolution: 0 },
      { 1: 0, 2: 3 },
      [],
      pack,
    );
    const pack1 = packOf(await streams(1));
    expect(pack1?.behaviorHints?.bingeGroup).toBe(PACK_GROUP);
    await play(pack1 as StremioStream);
    const next = await streams(2);
    const pack2 = autoplayNext(next, pack1 as StremioStream);
    expect(hashOf(pack2)).toBe(PACK);
    expect(pack2?.url).toContain("s=1&e=2&f=2");
    await play(pack2 as StremioStream);
    expect(h.integ.resolve).toHaveBeenLastCalledWith(
      expect.objectContaining({ infoHash: PACK, season: 1, episode: 2, fileId: "2" }),
    );
  });

  it("only remembers packs per addon and show", async () => {
    const { h, addon, streams, play } = await setup({ maxResults: 3 }, { 1: 0 });
    await play(packOf(await streams(1)) as StremioStream);
    expect([...h.repo.pins.pins.keys()]).toEqual([`${addon.id}|tt0903747`]);
  });
});
