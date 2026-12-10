/**
 * End to end over a real torrent database answer (neagley-fixture.ts): season packs of a show
 * reach the person for an episode, and the preview's ?explain=1 says what became of every
 * candidate (admins only).
 */
import { describe, expect, it } from "vite-plus/test";
import type { PreviewExplainRow, PreviewResult } from "@shared/api.ts";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import type { Availability, MediaMeta } from "../core/types.ts";
import { engine } from "../engine/index.ts";
import { createSource } from "../sources/registry.ts";
import type { TorrentDbItem } from "../sources/torrent-db.ts";
import {
  BLACKTV_DV,
  BLACKTV_HDR,
  BLACKTV_HDR_TAGGED,
  CAKES_E08,
  FRQC_PACK,
  NEAGLEY_ITEMS,
  NTB_E01,
  NTB_E08_DV,
  NTB_PACK,
} from "./neagley-fixture.ts";
import { harness, seedAddon, T0 } from "./test-fakes.ts";
import { ADMIN, ALICE, world } from "./test-users.ts";

const META: MediaMeta = {
  type: "series",
  imdbId: "tt33539520",
  tmdbId: 1,
  title: "Neagley",
  aliases: [],
  year: 2026,
  seasonEpisodeCounts: { 1: 8 },
  originalLanguage: "en",
};

/** the reporting person's template: cached first, then resolution, source, codec, size */
const PROFILE: FilterProfile = {
  ...DEFAULT_FILTERS,
  sort: ["cached", "resolution", "source", "codec", "size"],
  maxResults: 20,
  maxPerResolution: 5,
};

const hashOf = (item: TorrentDbItem) => item.hash ?? "";

async function setup(filters: FilterProfile) {
  const h = harness({ deps: { engine }, indexer: false });
  h.integ.resolveMeta.mockImplementation(async () => META);
  await h.repo.insertSource({
    id: "src-db",
    kind: "torrent-db",
    name: "HashDb",
    enabled: true,
    position: 0,
    config: { url: "https://hashdb.example.com" },
    secretEnc: null,
    keyHint: null,
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0).toISOString(),
  });
  // the database answers the show's id with the fixture; nothing else is reachable
  const dbFetch: typeof fetch = async (input) =>
    (input instanceof Request ? input.url : input.toString()).startsWith(
      "https://hashdb.example.com/v0/torrents?sid=tt33539520",
    )
      ? Response.json({ data: { items: NEAGLEY_ITEMS, total_items: NEAGLEY_ITEMS.length } })
      : new Response("not found", { status: 404 });
  h.integ.factories.createSource = (spec, ctx) =>
    spec.kind === "torrent-db"
      ? createSource(spec, { ...ctx, fetch: dbFetch })
      : spec.kind === "learned"
        ? createSource(spec, ctx)
        : { id: spec.id, search: async () => [] };
  // everything is cached on the debrid service, with the torrent's files
  const byHash = new Map(NEAGLEY_ITEMS.map((i) => [hashOf(i), i]));
  h.integ.availability.mockImplementation(
    async (hashes) =>
      new Map<string, Availability>(
        hashes.map((x) => [
          x,
          {
            cached: true,
            files: (byHash.get(x)?.files ?? []).map((f, i) => ({
              id: String(i),
              name: f.n ?? "",
              sizeBytes: f.s ?? 0,
            })),
          },
        ]),
      ),
  );
  const addon = await seedAddon(h.repo, { filters });
  const preview = async () => {
    const res = await h.call(
      `/api/addons/${addon.id}/preview?type=series&id=tt33539520:1:8&explain=1`,
    );
    expect(res.status).toBe(200);
    return (await res.json()) as PreviewResult;
  };
  return { preview };
}

function rowOf(body: PreviewResult, item: TorrentDbItem): PreviewExplainRow | undefined {
  return body.explain?.rows.find((r) => r.infoHash === hashOf(item));
}

describe("season packs for an episode (torrent database answer)", () => {
  it("serves the NTb and the Chinese-named BlackTV season packs among the 2160p streams", async () => {
    const { preview } = await setup(PROFILE);
    const body = await preview();
    const served = body.explain?.rows.filter((r) => r.fate === "shown").map((r) => r.infoHash);
    expect(served).toEqual(
      expect.arrayContaining([hashOf(NTB_PACK), hashOf(BLACKTV_DV), hashOf(FRQC_PACK)]),
    );
    // the pack's own E08 file plays, not the whole pack's size
    expect(rowOf(body, NTB_PACK)).toMatchObject({
      fate: "shown",
      resolution: "2160p",
      fileName: "Neagley.S01E08.Touched.2160p.AMZN.WEB-DL.DDP5.1.DV.H.265-NTb.mkv",
      fileSizeBytes: 7_628_946_515,
    });
    expect(rowOf(body, BLACKTV_DV)).toMatchObject({
      fate: "shown",
      fileName: "Neagley.S01E08.Touched.2160p.AMZN.WEB-DL.DDP.5.1.Atmos.DV.H.265-BlackTV.mkv",
    });
    expect(body.streams.map((s) => s.release)).toContain(BLACKTV_DV.name);
  });

  it("explains a pack cut by the per-resolution cap, with its place", async () => {
    const { preview } = await setup(PROFILE);
    const body = await preview();
    // five larger 2160p E08 files rank ahead of the HDR10+ pack's
    expect(rowOf(body, CAKES_E08)?.fate).toBe("shown");
    expect(rowOf(body, NTB_E08_DV)?.fate).toBe("shown");
    expect(rowOf(body, BLACKTV_HDR)).toMatchObject({
      fate: "capped",
      rank: 6,
      detail: "#6 at 2160p; at most 5 each",
    });
    // the same pack under another hash is its hidden twin
    expect(rowOf(body, BLACKTV_HDR_TAGGED)).toMatchObject({ fate: "twin" });
    expect(rowOf(body, BLACKTV_HDR_TAGGED)?.detail).toContain("BlackTV");
    // the database's torrents of other episodes never become candidates
    expect(rowOf(body, NTB_E01)).toBeUndefined();
    // shown first, bounded, one row per torrent
    expect(body.explain?.rows[0]?.fate).toBe("shown");
    expect(body.explain?.truncated).toBe(false);
    expect(body.explain?.total).toBe(body.explain?.rows.length);
  });

  it("serves both BlackTV packs when the cap leaves room", async () => {
    const { preview } = await setup({ ...PROFILE, maxPerResolution: 10 });
    const body = await preview();
    expect(rowOf(body, BLACKTV_DV)?.fate).toBe("shown");
    expect(rowOf(body, BLACKTV_HDR)?.fate).toBe("shown");
    expect(rowOf(body, NTB_PACK)?.fate).toBe("shown");
  });
});

describe("explained fates", () => {
  it("names the filter rule that dropped a release", async () => {
    const { preview } = await setup({ ...PROFILE, hdrMode: "no-dv" });
    const body = await preview();
    // cut before the debrid check, by the first rule that fails
    expect(rowOf(body, FRQC_PACK)).toMatchObject({ fate: "dropped", detail: "hdr" });
    expect(rowOf(body, NTB_PACK)).toMatchObject({ fate: "dropped", detail: "hdr" });
    expect(rowOf(body, BLACKTV_HDR)?.fate).toBe("shown");
  });

  it("names the per-source cap, with the release's place in its source", async () => {
    const { preview } = await setup({ ...PROFILE, maxPerResolution: 0, maxPerSource: 3 });
    const body = await preview();
    const rows = body.explain?.rows ?? [];
    // every fixture release is WEB-DL: three are shown, the next is capped by its source
    expect(rows.filter((r) => r.fate === "shown")).toHaveLength(3);
    const capped = rows.filter((r) => r.fate === "capped");
    expect(capped[0]).toMatchObject({ rank: 4, detail: "#4 WEB-DL; at most 3 per source" });
    expect(capped.every((r) => r.detail?.endsWith("; at most 3 per source"))).toBe(true);
  });
});

describe("GET /api/addons/:id/preview?explain=1", () => {
  it("is for admins only; the plain preview stays open to the addon's owner", async () => {
    const h = await world();
    const path = "/api/addons/addon-a/preview?type=series&id=tt0903747:1:2";
    expect((await h.as(ALICE, path)).status).toBe(200);
    expect((await h.as(ALICE, `${path}&explain=1`)).status).toBe(403);
    const plain = (await (await h.as(ADMIN, path)).json()) as PreviewResult;
    expect(plain.explain).toBeUndefined();
    const res = await h.as(ADMIN, `${path}&explain=1`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PreviewResult;
    expect(body.explain?.rows.length).toBeGreaterThan(0);
    // nothing in it carries a play URL, token or key
    const text = JSON.stringify(body.explain);
    expect(text).not.toMatch(/\/u\/|tok_|secret|https?:/);
  });
});
