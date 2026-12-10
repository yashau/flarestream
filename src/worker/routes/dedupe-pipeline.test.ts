/**
 * End to end: one release reported by three sources, under different decorations, size
 * precisions and info hashes, is served as one stream that names every source.
 */
import { describe, expect, it } from "vite-plus/test";
import type { Availability, SourceResult, StremioStream } from "../core/types.ts";
import { engine } from "../engine/index.ts";
import { encryptSecret } from "../lib/crypto.ts";
import { createSource } from "../sources/registry.ts";
import { harness, HASH_A, seedAddon, T0, TEST_ENCRYPTION_KEY, TEST_ORIGIN } from "./test-fakes.ts";

const HASH_C = "c".repeat(40);
const HASH_D = "d".repeat(40);
const EXACT = 1_503_238_554; // 1.4 GiB

const res = (over: Partial<SourceResult> & { title: string }): SourceResult => ({
  infoHash: null,
  sizeBytes: EXACT,
  seeders: null,
  origin: "idx",
  magnet: null,
  downloadUrl: null,
  ...over,
});

/** what each configured source returns, by its name */
const BY_SOURCE: Record<string, SourceResult[]> = {
  // no hash yet: resolved from the .torrent link
  Indexer: [
    res({
      title: "Breaking.Bad.S01E02.1080p.WEB-DL.x264-GRP[eztv]",
      downloadUrl: "https://indexer.example.com/dl/1",
      seeders: 10,
    }),
  ],
  // the same torrent through another indexer, decorated differently
  Jackett: [
    res({
      title: "www.Torrenting.com - Breaking Bad S01E02 1080p WEB-DL x264-GRP",
      downloadUrl: "https://jackett.example/dl/9",
      seeders: 30,
    }),
  ],
  // another torrent of the same release: file name as title, size rounded ("1.4 GB")
  Addon: [
    res({
      title: "Breaking.Bad.S01E02.1080p.WEB-DL.x264-GRP.mkv",
      infoHash: HASH_C,
      sizeBytes: 1_400_000_000,
      sizeTolerance: 156_925_645,
      seeders: 5,
    }),
    // a different encode of the same episode stays separate
    res({ title: "Breaking.Bad.S01E02.720p.WEB-DL.x264-GRP", infoHash: HASH_D, seeders: 7 }),
  ],
};

const HASH_OF: Record<string, string> = {
  "https://indexer.example.com/dl/1": HASH_A,
  "https://jackett.example/dl/9": HASH_A,
};

async function seedSource(h: ReturnType<typeof harness>, id: string, name: string, pos: number) {
  await h.repo.insertSource({
    id,
    kind: "torznab",
    name,
    enabled: true,
    position: pos,
    config: { url: `https://${id}.example/torznab` },
    secretEnc: await encryptSecret("key-0123456789", TEST_ENCRYPTION_KEY),
    keyHint: "6789",
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0).toISOString(),
  });
}

async function setup(cached: (hash: string) => boolean) {
  const h = harness({ deps: { engine } });
  await seedSource(h, "src-jackett", "Jackett", 1);
  await seedSource(h, "src-addon", "Addon", 2);
  const f = h.integ.factories;
  f.createSource = (spec, ctx) =>
    spec.kind === "learned"
      ? createSource(spec, ctx)
      : { id: spec.id, search: async () => BY_SOURCE[spec.name] ?? [] };
  f.resolveInfoHashes = async (results) =>
    results
      .map((r) => (r.infoHash ? r : { ...r, infoHash: HASH_OF[r.downloadUrl ?? ""] ?? null }))
      .filter((r) => r.infoHash);
  h.integ.availability.mockImplementation(
    async (hashes) => new Map<string, Availability>(hashes.map((x) => [x, { cached: cached(x) }])),
  );

  const addon = await seedAddon(h.repo);
  const get = async () =>
    (await (
      await h.call(`/u/${addon.token}/stream/series/tt0903747:1:2.json`, {}, TEST_ORIGIN)
    ).json()) as { streams: StremioStream[] };
  return { h, get };
}

async function search(cached: (hash: string) => boolean) {
  return (await setup(cached)).get();
}

const served = (body: { streams: StremioStream[] }) =>
  body.streams.map((s) => s.url.split("/play/")[1]?.slice(0, 40));

describe("dedupe across sources", () => {
  it("serves one release from three sources once, naming every source", async () => {
    // the addon serves cached streams only: the exact-size torrent is not cached, so the
    // rounded-size one is kept for the release
    const body = await search((x) => x !== HASH_A);
    const hashes = body.streams.map((s) => s.url.split("/play/")[1]?.slice(0, 40));
    expect(hashes).toEqual([HASH_C, HASH_D]);
    const first = body.streams[0]?.description ?? "";
    expect(first).toContain("📡 Addon, Jackett, Indexer");
    // the most seeders seen for the release
    expect(first).toContain("👤 30");
    expect(body.streams[1]?.description).toContain("📡 Addon");
    expect(body.streams[1]?.description).not.toContain("Indexer");
  });

  it("keeps the most seeded torrent of the release when all are cached", async () => {
    const body = await search(() => true);
    const hashes = body.streams.map((s) => s.url.split("/play/")[1]?.slice(0, 40));
    expect(hashes).toEqual([HASH_A, HASH_D]);
    expect(body.streams[0]?.description).toContain("📡 Jackett, Indexer, Addon");
    expect(body.streams[0]?.description).toContain("👤 30");
  });

  it("puts the hidden twin in place of a kept torrent marked failed, never both", async () => {
    const { h, get } = await setup(() => true);
    const day = 86_400_000;
    expect(served(await get())).toEqual([HASH_A, HASH_D]);
    await h.repo.recordFailedHash({
      hash: HASH_A,
      reason: "failed",
      until: new Date(T0 + 7 * day).toISOString(),
      at: new Date(T0).toISOString(),
    });
    // from the cached pool: the twin takes the release's place, ahead of the 720p
    const body = await get();
    expect(served(body)).toEqual([HASH_C, HASH_D]);
    expect(body.streams[0]?.description).toContain("📡 Jackett, Indexer, Addon");
    // no new search ran: the twin came from the cached pool
    expect(h.integ.availability).toHaveBeenCalledTimes(1);
  });
});
