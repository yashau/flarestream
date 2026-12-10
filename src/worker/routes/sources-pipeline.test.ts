/**
 * Several sources through the stream route / preview: learned hashes, configured sources,
 * per-addon selection, merged origins and per-source counts.
 */
import { describe, expect, it, vi } from "vite-plus/test";
import type { PreviewResult } from "@shared/api.ts";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import type { StremioStream } from "../core/types.ts";
import { encryptSecret } from "../lib/crypto.ts";
import { engine } from "../engine/index.ts";
import { RANK_HINT_PROVIDERS, type RankHintProvider } from "../sources/hints.ts";
import {
  HASH_A,
  HASH_B,
  harness,
  INDEXER_LABEL,
  seedAddon,
  sourceResult,
  T0,
  TEST_ENCRYPTION_KEY,
  TEST_ORIGIN,
} from "./test-fakes.ts";

const O = TEST_ORIGIN;
const PATH = (token: string) => `/u/${token}/stream/series/tt0903747:1:2.json`;

async function seedJackett(h: ReturnType<typeof harness>, enabled = true) {
  await h.repo.insertSource({
    id: "src-jackett",
    kind: "torznab",
    name: "Jackett",
    enabled,
    position: 0,
    config: { url: "https://jackett.example/torznab" },
    secretEnc: await encryptSecret("jk-0123456789", TEST_ENCRYPTION_KEY),
    keyHint: "6789",
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0).toISOString(),
  });
}

describe("multi-source search", () => {
  it("learns matched hashes after the response and answers from them later", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await h.call(PATH(addon.token), {}, O);
    expect([...h.repo.learned.hashes.keys()].sort()).toEqual([HASH_A, HASH_B]);
    expect(h.repo.learned.hashes.get(HASH_A)?.torboxCachedAt).toBe(new Date(T0).toISOString());

    // the next search (another addon, the indexer down) still finds them, instantly
    h.integ.search.mockRejectedValueOnce(new Error("indexer down"));
    const other = await seedAddon(h.repo, {
      id: "a2",
      token: "tok_zyxwvutsrqponmlkjihgfedcba9876543210ZYXWV",
    });
    const res = (await (await h.call(PATH(other.token), {}, O)).json()) as {
      streams: StremioStream[];
    };
    expect(res.streams.map((s) => s.url.split("/play/")[1]?.slice(0, 40))).toEqual([
      HASH_A,
      HASH_B,
    ]);
    const err = h.repo.events.find((e) => e.kind === "error" && e.addonId === "a2");
    expect(err?.detail).toBe(`${INDEXER_LABEL} search failed: indexer down`);
  });

  it("searches enabled configured sources, merges their origins into the description", async () => {
    const h = harness({ deps: { engine } });
    await seedJackett(h);
    const addon = await seedAddon(h.repo);
    const res = (await (await h.call(PATH(addon.token), {}, O)).json()) as {
      streams: StremioStream[];
    };
    expect(h.integ.search).toHaveBeenCalledTimes(2);
    expect(res.streams[0]?.description).toContain("📡 Indexer, Jackett");
  });

  it("honours the addon's source selection (learned always runs)", async () => {
    const h = harness();
    await seedJackett(h);
    const addon = await seedAddon(h.repo, {
      filters: { ...DEFAULT_FILTERS, sources: ["src-jackett"] },
    });
    await h.call(PATH(addon.token), {}, O);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
    const disabled = harness();
    await seedJackett(disabled, false);
    const a2 = await seedAddon(disabled.repo, {
      filters: { ...DEFAULT_FILTERS, sources: ["src-jackett"] },
    });
    await disabled.call(PATH(a2.token), {}, O);
    expect(disabled.integ.search).not.toHaveBeenCalled();
  });

  it("ranks preferred release groups first when an enabled source gives that hint", async () => {
    const h = harness({ deps: { engine }, indexer: false });
    await seedJackett(h);
    const two = [
      sourceResult("Breaking.Bad.S01E02.2160p.WEB-DL.x264-BIG", HASH_A),
      sourceResult("Breaking.Bad.S01E02.720p.WEB-DL.x264-Fav", HASH_B),
    ];
    h.integ.search.mockResolvedValue(two);
    const provider = vi.fn<RankHintProvider>(async () => ({
      preferGroups: { best: ["fav"], alternatives: [] },
    }));
    RANK_HINT_PROVIDERS.torznab = provider;
    try {
      const addon = await seedAddon(h.repo);
      const res = (await (await h.call(PATH(addon.token), {}, O)).json()) as {
        streams: StremioStream[];
      };
      expect(res.streams.map((s) => s.url.split("/play/")[1]?.slice(0, 40))).toEqual([
        HASH_B,
        HASH_A,
      ]);
      expect(provider).toHaveBeenCalledOnce();
    } finally {
      delete RANK_HINT_PROVIDERS.torznab;
    }
    const plain = harness({ deps: { engine } });
    plain.integ.search.mockResolvedValue(two);
    const a2 = await seedAddon(plain.repo);
    const res = (await (await plain.call(PATH(a2.token), {}, O)).json()) as {
      streams: StremioStream[];
    };
    expect(res.streams[0]?.url).toContain(HASH_A);
  });

  it("shows per-source counts in the admin preview", async () => {
    const h = harness();
    await seedJackett(h);
    h.integ.search.mockResolvedValueOnce([sourceResult("Breaking.Bad.S01E02.720p", HASH_A)]);
    h.integ.search.mockRejectedValueOnce(new Error("timeout"));
    const addon = await seedAddon(h.repo);
    const res = (await (
      await h.call(`/api/addons/${addon.id}/preview?type=series&id=tt0903747:1:2`)
    ).json()) as PreviewResult;
    expect(res.warnings?.[0]).toBe(
      `sources: learned 0, library 0, ${INDEXER_LABEL} 1, torznab:Jackett failed`,
    );
    expect(res.warnings).toContain("torznab:Jackett search failed: timeout");
    expect(res.streams).toHaveLength(1);
  });
});
