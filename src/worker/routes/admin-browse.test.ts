import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { BrowsePreviewInput, BrowsePreviewResult } from "@shared/api.ts";
import type { BrowseSettings } from "@shared/browse.ts";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import type { ProviderTables } from "../browse/providers.ts";
import type { CatalogQuery, MetaPreview } from "../browse/types.ts";
import { harness, seedAddon } from "./test-fakes.ts";

const fake = vi.hoisted(() => ({ tables: null as ProviderTables | null }));

vi.mock("../browse/providers.ts", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../browse/providers.ts")>();
  return { ...mod, providerTables: () => fake.tables ?? mod.providerTables() };
});

const item = (n: number): MetaPreview => ({
  id: `tmdb:${n}`,
  type: "movie",
  name: `Title ${n}`,
  ...(n === 1 ? { poster: "https://image.example/1.jpg", releaseInfo: "1999" } : {}),
});

function withProvider(id: string, list: (q: CatalogQuery) => Promise<{ metas: MetaPreview[] }>) {
  fake.tables = { catalogs: new Map([[id, { ids: [id], list }]]), meta: [], enrichers: [] };
}

async function setup(saved?: BrowseSettings, env: Record<string, string> = {}) {
  const h = harness({ env });
  const addon = await seedAddon(h.repo, { filters: { ...DEFAULT_FILTERS, browse: saved } });
  const preview = async (input: Partial<BrowsePreviewInput>, addonId = addon.id) => {
    const res = await h.call(`/api/addons/${addonId}/browse-preview`, h.json("POST", input));
    return { status: res.status, body: (await res.json()) as BrowsePreviewResult };
  };
  return { h, preview };
}

beforeEach(() => {
  fake.tables = null;
});

describe("POST /api/addons/:id/browse-preview", () => {
  it("returns the first items of a catalog, at most 12", async () => {
    const list = vi.fn(async () => ({ metas: Array.from({ length: 20 }, (_, i) => item(i + 1)) }));
    withProvider("fs.tmdb.trending", list);
    const { preview } = await setup(undefined, { TMDB_API_KEY: "tmdb-key" });
    const { status, body } = await preview({ type: "movie", catalog: "fs.tmdb.trending" });
    expect(status).toBe(200);
    expect(body.skipped).toBeNull();
    expect(body.name).toBe("Trending Movies");
    expect(body.total).toBe(20);
    expect(body.items).toHaveLength(12);
    expect(body.items[0]).toEqual({
      id: "tmdb:1",
      name: "Title 1",
      poster: "https://image.example/1.jpg",
      releaseInfo: "1999",
    });
    expect(body.items[1]?.poster).toBeNull();
  });

  it("previews unsaved settings: a list slot bound only in the editor", async () => {
    const list = vi.fn(async (_q: CatalogQuery) => ({ metas: [item(7)] }));
    withProvider("fs.list.2", list);
    // saved settings bind nothing; the editor's unsaved ones win
    const { preview } = await setup({ region: "GB" });
    const slot = { slot: 2, type: "series", source: "tmdb-list", ref: "8288" } as const;
    const { body } = await preview({
      type: "series",
      catalog: "fs.list.2",
      browse: { slots: [slot] },
    });
    expect(body.skipped).toBeNull();
    expect(body.items.map((i) => i.id)).toEqual(["tmdb:7"]);
    expect(list.mock.calls[0]?.[0].slot).toEqual(slot);
  });

  it("says why a row is empty without asking the provider", async () => {
    const list = vi.fn(async () => ({ metas: [item(1)] }));
    withProvider("fs.tmdb.trending", list);
    const { preview } = await setup(
      { catalogs: { "movie/fs.tmdb.trending": false } },
      {
        TMDB_API_KEY: "tmdb-key",
      },
    );
    expect((await preview({ type: "movie", catalog: "fs.tmdb.trending" })).body.skipped).toBe(
      "disabled",
    );
    // an unbound slot is off
    expect((await preview({ type: "movie", catalog: "fs.list.1" })).body.skipped).toBe("disabled");
    expect((await preview({ type: "movie", catalog: "fs.search" })).body.skipped).toBe(
      "search required",
    );
    expect((await preview({ type: "movie", catalog: "fslib-library" })).body.skipped).toBe(
      "library",
    );
    expect(list).not.toHaveBeenCalled();
  });

  it("reports a missing key and a missing provider", async () => {
    const { preview } = await setup(undefined, { TMDB_API_KEY: "" });
    expect((await preview({ type: "movie", catalog: "fs.tmdb.popular" })).body.skipped).toBe(
      "key missing",
    );
    // keyless and default-on, but no provider claims it (stubbed: real catalogs all get one)
    fake.tables = { catalogs: new Map(), meta: [], enrichers: [] };
    expect((await preview({ type: "series", catalog: "fs.anime.trending" })).body.skipped).toBe(
      "no provider",
    );
  });

  it("asks Discover-only rows with their first option by default", async () => {
    const list = vi.fn(async (_q: CatalogQuery) => ({ metas: [item(1)] }));
    withProvider("fs.imdb.top", list);
    const { preview } = await setup();
    await preview({ type: "movie", catalog: "fs.imdb.top" });
    await preview({ type: "movie", catalog: "fs.imdb.top", genre: "Drama" });
    expect(list.mock.calls.map((c) => c[0].extra.genre)).toEqual(["All", "Drama"]);
  });

  it("reports a provider failure, redacted", async () => {
    withProvider("fs.tmdb.trending", async () => {
      throw new Error("401 for api_key=tmdb-secret-key");
    });
    const { preview } = await setup(undefined, { TMDB_API_KEY: "tmdb-secret-key" });
    const { body } = await preview({ type: "movie", catalog: "fs.tmdb.trending" });
    expect(body.items).toEqual([]);
    expect(body.error).toBeDefined();
    expect(body.error).not.toContain("tmdb-secret-key");
  });

  it("refuses unknown addons, unknown catalogs and invalid settings", async () => {
    const { preview } = await setup();
    expect((await preview({ type: "movie", catalog: "fs.tmdb.trending" }, "nope")).status).toBe(
      404,
    );
    expect((await preview({ type: "movie", catalog: "fs.nope" })).status).toBe(400);
    expect(
      (await preview({ type: "movie", catalog: "fs.tmdb.trending", browse: { region: "usa" } }))
        .status,
    ).toBe(400);
  });
});
