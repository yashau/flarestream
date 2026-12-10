/**
 * Packs and their next episode across naming styles (scene, anime/fansub, absolute numbering,
 * odd episode markers): the pack is recognised as covering the episode, the right file is
 * picked inside it, and the binge group keeps the next episode on the same torrent / team.
 */
import { describe, expect, it } from "vite-plus/test";
import type { DebridFile, MediaMeta, PlayTarget } from "../core/types.ts";
import { bingeGroup, hashDigest } from "./format.ts";
import { matchesRequest } from "./match.ts";
import { selectFile } from "./select-file.ts";
import { candidate, episodeReq, GB } from "./testing.ts";
import { parseRelease } from "./title.ts";

const anime: MediaMeta = {
  type: "series",
  imdbId: "tt0000001",
  tmdbId: 1,
  title: "Kaiju Diaries",
  aliases: [],
  year: 2020,
  seasonEpisodeCounts: { 1: 28, 2: 12 },
};

let fileSeq = 0;
function files(...names: (string | [string, number])[]): DebridFile[] {
  return names.map((n) => {
    const [name, gb] = typeof n === "string" ? [n, 1] : n;
    fileSeq += 1;
    return { id: String(fileSeq), name, sizeBytes: gb * GB };
  });
}

function target(title: string, season: number, episode: number, absolute?: number): PlayTarget {
  return {
    infoHash: "a".repeat(40),
    type: "series",
    season,
    episode,
    title,
    absoluteEpisode: absolute ?? null,
  };
}

const pick = (fs: DebridFile[], t: PlayTarget) => selectFile(fs, t)?.name ?? null;

describe("next episode inside a pack: file selection across naming styles", () => {
  it("fansub absolute numbering: [Group] Show - 05 [1080p].mkv", () => {
    const title = "[Kaz] Kaiju Diaries (01-12) [1080p]";
    const fs = files(
      "[Kaz] Kaiju Diaries - 04 [1080p].mkv",
      "[Kaz] Kaiju Diaries - 05 [1080p].mkv",
      "[Kaz] Kaiju Diaries - 06 [1080p].mkv",
    );
    expect(pick(fs, target(title, 1, 5, 5))).toBe("[Kaz] Kaiju Diaries - 05 [1080p].mkv");
    expect(pick(fs, target(title, 1, 6, 6))).toBe("[Kaz] Kaiju Diaries - 06 [1080p].mkv");
  });

  it("absolute numbers spanning seasons (S02E05 = episode 33 of a 1–40 batch)", () => {
    const title = "[Kaz] Kaiju Diaries (01-40) [1080p]";
    const names = Array.from(
      { length: 40 },
      (_, i) => `[Kaz] Kaiju Diaries - ${String(i + 1).padStart(2, "0")} [1080p].mkv`,
    );
    const fs = files(...names);
    expect(pick(fs, target(title, 2, 5, 33))).toBe("[Kaz] Kaiju Diaries - 33 [1080p].mkv");
    expect(pick(fs, target(title, 2, 6, 34))).toBe("[Kaz] Kaiju Diaries - 34 [1080p].mkv");
    // never season 1's episode 5 for S02E05
    expect(pick(fs, target(title, 2, 5, 33))).not.toBe("[Kaz] Kaiju Diaries - 05 [1080p].mkv");
    expect(pick(fs, target(title, 1, 5, 5))).toBe("[Kaz] Kaiju Diaries - 05 [1080p].mkv");
  });

  it.each([
    ["Kaiju Diaries - S02E05.mkv", "Kaiju Diaries - S02E06.mkv"],
    ["Kaiju Diaries 2x05.mkv", "Kaiju Diaries 2x06.mkv"],
    ["Season 2/Kaiju.Diaries.E05.mkv", "Season 2/Kaiju.Diaries.E06.mkv"],
    ["Season 2/Episode 05.mkv", "Season 2/Episode 06.mkv"],
    ["Season 2/EP05.mkv", "Season 2/EP06.mkv"],
    ["Season 2/第05話.mkv", "Season 2/第06話.mkv"],
    [
      "Season 2/[Kaz] Kaiju Diaries - 05v2 [1080p].mkv",
      "Season 2/[Kaz] Kaiju Diaries - 06 [1080p].mkv",
    ],
    ["Season 2/05v2.mkv", "Season 2/06.mkv"],
  ])("picks %s for S02E05 and the next file for S02E06", (e05, e06) => {
    const title = "Kaiju.Diaries.S01-S02.1080p.WEB";
    const s1 = e05.startsWith("Season 2/") ? e05.replace("Season 2/", "Season 1/") : null;
    // season 1's episode 5 (bigger) sits next to season 2's in the folder-named layouts
    const fs = s1 ? files(e05, e06, [s1, 3]) : files(e05, e06);
    expect(pick(fs, target(title, 2, 5, 33))).toBe(e05);
    expect(pick(fs, target(title, 2, 6, 34))).toBe(e06);
  });

  it("nested season folders in a multi-season batch whose numbering restarts per season", () => {
    const title = "[Kaz] Kaiju Diaries S01-S02 [Batch] [1080p]";
    const fs = files(
      ["Kaiju Diaries/Season 01/[Kaz] Kaiju Diaries - 05 [1080p].mkv", 2],
      ["Kaiju Diaries/Season 02/[Kaz] Kaiju Diaries - 05 [1080p].mkv", 1],
      ["Kaiju Diaries/Season 02/[Kaz] Kaiju Diaries - 06 [1080p].mkv", 1],
    );
    expect(pick(fs, target(title, 2, 5, 33))).toBe(
      "Kaiju Diaries/Season 02/[Kaz] Kaiju Diaries - 05 [1080p].mkv",
    );
    expect(pick(fs, target(title, 1, 5, 5))).toBe(
      "Kaiju Diaries/Season 01/[Kaz] Kaiju Diaries - 05 [1080p].mkv",
    );
  });

  it("never picks specials, OVA, NCOP/NCED or other extras as the episode", () => {
    const title = "[Kaz] Kaiju Diaries (01-12) [BD 1080p]";
    const real = "[Kaz] Kaiju Diaries - 05 [BD 1080p].mkv";
    // every extra is bigger than the real file, so only the rules keep them out
    const fs = files(
      ["[Kaz] Kaiju Diaries - NCOP 05 [BD 1080p].mkv", 5],
      ["[Kaz] Kaiju Diaries - 05 NCED [BD 1080p].mkv", 5],
      ["[Kaz] Kaiju Diaries - NCED05 [BD 1080p].mkv", 5],
      ["[Kaz] Kaiju Diaries - OVA 05 [BD 1080p].mkv", 5],
      ["[Kaz] Kaiju Diaries - 05 (OVA) [BD 1080p].mkv", 5],
      ["[Kaz] Kaiju Diaries - SP05 [BD 1080p].mkv", 5],
      ["[Kaz] Kaiju Diaries - Special 05 [BD 1080p].mkv", 5],
      ["Specials/[Kaz] Kaiju Diaries - 05 [BD 1080p].mkv", 5],
      ["OVA/[Kaz] Kaiju Diaries - 05 [BD 1080p].mkv", 5],
      ["NC/[Kaz] Kaiju Diaries - 05 [BD 1080p].mkv", 5],
      ["Extras/[Kaz] Kaiju Diaries - 05 [BD 1080p].mkv", 5],
      ["[Kaz] Kaiju Diaries - 05 Preview [BD 1080p].mkv", 5],
      ["[Kaz] Kaiju Diaries - Menu 05 [BD 1080p].mkv", 5],
      [real, 1],
    );
    expect(pick(fs, target(title, 1, 5, 5))).toBe(real);
    // specials answer season 0 (how Stremio asks for them), creditless/menu/preview never
    const special = pick(fs, target(title, 0, 5));
    expect(special).toMatch(/OVA|SP05|Special/);
    expect(special).not.toMatch(/NC|Menu|Preview|Extras/);
  });

  it("does not treat a torrent folder that merely mentions extras as an extras folder", () => {
    const title = "[Kaz] Kaiju Diaries (01-12 + OVA + NCOP) [BD 1080p]";
    const real = "[Kaz] Kaiju Diaries (01-12 + OVA + NCOP) [BD 1080p]/[Kaz] Kaiju Diaries - 05.mkv";
    expect(pick(files(real), target(title, 1, 5, 5))).toBe(real);
  });
});

describe("pack covers the requested episode", () => {
  it.each([
    ["[Kaz] Kaiju Diaries [Batch] [1080p]", 1, 5, 5],
    ["[Kaz] Kaiju Diaries (01-12) [1080p]", 1, 5, 5],
    ["[Kaz] Kaiju Diaries [01-12] [1080p]", 1, 12, 12],
    ["[Kaz] Kaiju Diaries 01-12 [1080p]", 1, 5, 5],
    ["Kaiju Diaries Complete 1080p WEB", 2, 5, 33],
    ["Kaiju.Diaries.COMPLETE.1080p.WEB", 2, 5, 33],
    ["Kaiju.Diaries.S01-S02.1080p.WEB", 2, 5, 33],
    ["[Kaz] Kaiju Diaries S01-S02 [Batch] [1080p]", 2, 5, 33],
    ["[Kaz] Kaiju Diaries (01-40) [1080p]", 2, 5, 33],
  ])("%s covers S%iE%i", (title, season, episode, absolute) => {
    const meta = { ...anime, absoluteEpisode: absolute };
    expect(matchesRequest(parseRelease(title), meta, episodeReq(season, episode))).toBe(true);
  });

  it("but not episodes outside the stated range", () => {
    const meta = { ...anime, absoluteEpisode: 13 };
    expect(
      matchesRequest(parseRelease("[Kaz] Kaiju Diaries (01-12) [1080p]"), meta, episodeReq(1, 13)),
    ).toBe(false);
    expect(
      matchesRequest(
        parseRelease("Kaiju.Diaries.S01-S02.1080p.WEB"),
        { ...anime, absoluteEpisode: 45 },
        episodeReq(3, 5),
      ),
    ).toBe(false);
  });
});

describe("binge groups for anime and odd names", () => {
  it.each([
    "[Kaz] Kaiju Diaries [Batch] [1080p]",
    "[Kaz] Kaiju Diaries (01-12) [1080p]",
    "[Kaz] Kaiju Diaries 01-12 [1080p]",
    "Kaiju Diaries Complete 1080p WEB",
    "[Kaz] Kaiju Diaries S01-S02 [Batch] [1080p]",
  ])("%s binges on its own torrent", (title) => {
    const hash = "c".repeat(40);
    expect(bingeGroup(candidate(title, { hash }), "series")).toBe(
      `flarestream|pack|${hashDigest(hash)}`,
    );
  });

  it("reads the fansub group from a leading [Group] for single episodes", () => {
    const g = (title: string) => bingeGroup(candidate(title), "series");
    expect(g("[SubsPlease] Kaiju Diaries - 05 (1080p) [A1B2C3D4].mkv")).toBe(
      "flarestream|1080p|unknown|sdr|unknown|subsplease",
    );
    // the next episode from the same team lands in the same group
    expect(g("[SubsPlease] Kaiju Diaries - 06 (1080p) [E5F6A7B8].mkv")).toBe(
      g("[SubsPlease] Kaiju Diaries - 05 (1080p) [A1B2C3D4].mkv"),
    );
    expect(g("[Erai-raws] Kaiju Diaries - 05 [1080p].mkv")).toBe(
      "flarestream|1080p|unknown|sdr|unknown|erairaws",
    );
    expect(g("Kaiju.Diaries.S02E05.1080p.WEB.H264-NTb")).toBe(
      "flarestream|1080p|webdl|sdr|avc|ntb",
    );
  });
});
