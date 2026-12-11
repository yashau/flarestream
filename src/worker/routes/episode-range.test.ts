/**
 * End to end for an episode (Reacher S04E08): a pack is a candidate only when the episodes it
 * states include the requested one, and a torrent whose listed files hold no file for it is
 * never served (the preview's ?explain=1 says why).
 */
import { describe, expect, it } from "vite-plus/test";
import type { PreviewExplainRow, PreviewResult } from "@shared/api.ts";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import type { Availability, MediaMeta, SourceResult } from "../core/types.ts";
import { engine } from "../engine/index.ts";
import { harness, seedAddon, T0 } from "./test-fakes.ts";

const META: MediaMeta = {
  type: "series",
  imdbId: "tt9288030",
  tmdbId: 1,
  title: "Reacher",
  aliases: [],
  year: 2022,
  seasonEpisodeCounts: { 4: 8 },
  originalLanguage: "en",
};

const PROFILE: FilterProfile = { ...DEFAULT_FILTERS, maxResults: 20, maxPerResolution: 0 };

const SITE = "【高清剧集网发布 www.DDHDTV.com】侠探杰克.第四季";
const TAIL = "[简繁英字幕].Reacher.S04.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.H.265-ADWeb";
const GB = 1024 ** 3;

interface Torrent {
  hash: string;
  name: string;
  episodes: number[];
}

const episodeFiles = (t: Torrent) =>
  t.episodes.map((e) => `Reacher.S04E${String(e).padStart(2, "0")}.WEB-DL-${t.hash[0]}.mkv`);

/** the live report: a pack of E01-E03 from the person's own library */
const FIRST_THREE: Torrent = {
  hash: "f099ef6c".padEnd(40, "0"),
  name: `${SITE}[第01-03集]${TAIL}`,
  episodes: [1, 2, 3],
};
const WHOLE_SEASON: Torrent = {
  hash: "a".repeat(40),
  name: `${SITE}[全8集]${TAIL}`,
  episodes: [1, 2, 3, 4, 5, 6, 7, 8],
};
const LAST_THREE: Torrent = {
  hash: "b".repeat(40),
  name: `${SITE}[第06-08集]${TAIL}`,
  episodes: [6, 7, 8],
};
const LATIN_RANGE: Torrent = {
  hash: "c".repeat(40),
  name: "Reacher.S04E01-E03.2160p.AMZN.WEB-DL.DDP5.1.H.265-GRP",
  episodes: [1, 2, 3],
};
/** named as a whole season, but its files stop at E05 */
const SHORT_PACK: Torrent = {
  hash: "d".repeat(40),
  name: "Reacher.S04.1080p.AMZN.WEB-DL.DDP5.1.H.264-LIB",
  episodes: [1, 2, 3, 4, 5],
};
const ALL = [FIRST_THREE, WHOLE_SEASON, LAST_THREE, LATIN_RANGE, SHORT_PACK];

async function setup() {
  const h = harness({ deps: { engine }, indexer: false });
  h.integ.resolveMeta.mockImplementation(async () => META);
  await h.repo.insertSource({
    id: "src-lib",
    kind: "torrent-db",
    name: "Library",
    enabled: true,
    position: 0,
    config: { url: "https://hashdb.example.com" },
    secretEnc: null,
    keyHint: null,
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0).toISOString(),
  });
  const results = ALL.map((t): SourceResult => ({
    infoHash: t.hash,
    title: t.name,
    sizeBytes: t.episodes.length * 6 * GB,
    seeders: null,
    origin: "library",
    magnet: null,
    downloadUrl: null,
  }));
  h.integ.factories.createSource = (spec) => ({ id: spec.id, search: async () => results });
  // all cached, with their files listed
  const filesOf = new Map(
    ALL.map((t) => [
      t.hash,
      episodeFiles(t).map((name, i) => ({ id: String(i), name, sizeBytes: 6 * GB })),
    ]),
  );
  h.integ.availability.mockImplementation(
    async (hashes) =>
      new Map<string, Availability>(
        hashes.map((x) => [x, { cached: true, files: filesOf.get(x) ?? [] }]),
      ),
  );
  const addon = await seedAddon(h.repo, { filters: PROFILE });
  const res = await h.call(
    `/api/addons/${addon.id}/preview?type=series&id=tt9288030:4:8&explain=1`,
  );
  expect(res.status).toBe(200);
  return (await res.json()) as PreviewResult;
}

const rowOf = (body: PreviewResult, t: Torrent): PreviewExplainRow | undefined =>
  body.explain?.rows.find((r) => r.infoHash === t.hash);

describe("packs for Reacher S04E08", () => {
  it("never offers the [第01-03集] pack or the S04E01-E03 range", async () => {
    const body = await setup();
    expect(body.streams.map((s) => s.release)).not.toContain(FIRST_THREE.name);
    expect(body.streams.map((s) => s.release)).not.toContain(LATIN_RANGE.name);
    expect(rowOf(body, FIRST_THREE)).toMatchObject({ fate: "no-match", fileName: null });
    expect(rowOf(body, LATIN_RANGE)?.fate).toBe("no-match");
  });

  it("serves the whole-season [全8集] and the [第06-08集] packs with their E08 file", async () => {
    const body = await setup();
    expect(rowOf(body, WHOLE_SEASON)).toMatchObject({
      fate: "shown",
      fileName: "Reacher.S04E08.WEB-DL-a.mkv",
    });
    expect(rowOf(body, LAST_THREE)).toMatchObject({
      fate: "shown",
      fileName: "Reacher.S04E08.WEB-DL-b.mkv",
    });
  });

  it("drops a pack whose listed files lack E08, saying so", async () => {
    const body = await setup();
    expect(body.streams.map((s) => s.release)).not.toContain(SHORT_PACK.name);
    expect(rowOf(body, SHORT_PACK)).toMatchObject({
      fate: "no-match",
      fileName: null,
      detail: "no file for S04E08 among its 5 files",
    });
    // only streams with a file for the episode are shown
    const shown = body.explain?.rows.filter((r) => r.fate === "shown") ?? [];
    expect(shown.map((r) => r.infoHash)).toEqual(
      expect.arrayContaining([WHOLE_SEASON.hash, LAST_THREE.hash]),
    );
    expect(shown).toHaveLength(2);
    expect(shown.every((r) => r.fileName !== null)).toBe(true);
  });
});
