import { describe, expect, it } from "vite-plus/test";
import type { Source, SourceTestResult } from "@shared/sources.ts";
import { decryptSecret } from "../lib/crypto.ts";
import { secretHint, SOURCE_TEST_META, SOURCE_TEST_SAMPLES } from "./admin-sources.ts";
import { harness, INDEXER_SOURCE_ID, seedAddon, TEST_ENCRYPTION_KEY } from "./test-fakes.ts";
import { DEFAULT_FILTERS } from "@shared/filters.ts";

const JACKETT_KEY = "jackett-key-0123456789";
const ADDON_URL = "https://addon.example/s3cr3t-config/manifest.json";

const list = async (h: ReturnType<typeof harness>) =>
  (await (await h.call("/api/sources")).json()) as Source[];

describe("/api/sources: last test and deletion", () => {
  it("keeps the last test result, for stored and implicit sources", async () => {
    const h = harness();
    const created = (await (
      await h.call(
        "/api/sources",
        h.json("POST", {
          kind: "torznab",
          name: "J",
          config: { url: "https://j.example/t" },
          secret: JACKETT_KEY,
        }),
      )
    ).json()) as Source;
    h.integ.search.mockRejectedValueOnce(new Error(`bad key ${JACKETT_KEY}`));
    await h.call(`/api/sources/${created.id}/test`, { method: "POST" });
    await h.call("/api/sources/builtin:learned/test", { method: "POST" });
    const all = await list(h);
    const stored = all.find((s) => s.id === created.id);
    expect(stored?.lastTest).toMatchObject({
      ok: false,
      error: "bad key ***",
      at: expect.any(String),
    });
    expect(all.find((s) => s.id === "builtin:learned")?.lastTest).toMatchObject({
      ok: true,
      results: 0,
    });
    expect(all.find((s) => s.id === INDEXER_SOURCE_ID)?.lastTest).toBeNull();
    expect(JSON.stringify(all)).not.toContain(JACKETT_KEY);
    // editing the source keeps it
    await h.call(`/api/sources/${created.id}`, h.json("PATCH", { name: "J2" }));
    expect((await list(h)).find((s) => s.id === created.id)?.lastTest?.ok).toBe(false);
  });

  it("removes a deleted id from addons' and templates' source lists", async () => {
    const h = harness();
    const at = "2026-01-01T00:00:00.000Z";
    await h.repo.insertTemplate({
      id: "t1",
      name: "T",
      description: "",
      filters: { ...DEFAULT_FILTERS, sources: ["gone"] },
      createdAt: at,
      updatedAt: at,
    });
    await seedAddon(h.repo, { filters: { ...DEFAULT_FILTERS, sources: ["gone", "kept"] } });
    await h.repo.insertSource({
      id: "gone",
      kind: "debrid-library",
      name: "L",
      enabled: true,
      position: 0,
      config: {},
      secretEnc: null,
      keyHint: null,
      createdAt: at,
      updatedAt: at,
    });
    expect((await h.call("/api/sources/gone", { method: "DELETE" })).status).toBe(200);
    const t = await h.repo.getTemplate("t1");
    expect(t?.filters.sources).toBeUndefined();
    expect("sources" in (t?.filters ?? {})).toBe(false);
    expect(t?.updatedAt).not.toBe(at);
    const [addon] = await h.repo.listAddons();
    expect(addon?.filters.sources).toEqual(["kept"]);
  });
});

describe("/test film sample", () => {
  it("carries the film's Russian and Brazilian titles for the localized sources", () => {
    expect(SOURCE_TEST_SAMPLES.rutor).toBeUndefined();
    expect(SOURCE_TEST_SAMPLES.comando).toBeUndefined();
    expect(SOURCE_TEST_META.localTitles).toEqual({
      "ru-RU": "Побег из Шоушенка",
      "pt-BR": "Um Sonho de Liberdade",
    });
  });
});

describe("/api/sources", () => {
  it("lists the built-in learned and debrid library sources read-only, then the stored ones", async () => {
    const h = harness();
    const list = (await (await h.call("/api/sources")).json()) as Source[];
    expect(list.map((s) => [s.id, s.kind, s.origin, s.readOnly])).toEqual([
      ["builtin:learned", "learned", "builtin", true],
      ["builtin:debrid-library", "debrid-library", "builtin", true],
      [INDEXER_SOURCE_ID, "torznab", "db", false],
    ]);
    expect(list.map((s) => s.name).slice(0, 2)).toEqual(["Learned hashes", "Debrid library"]);
    expect(list.map((s) => s.lastTest)).toEqual([null, null, null]);
    const none = harness({ indexer: false });
    expect(((await (await none.call("/api/sources")).json()) as Source[]).map((s) => s.id)).toEqual(
      ["builtin:learned", "builtin:debrid-library"],
    );
  });

  it("refuses to create, change or delete the built-in debrid library", async () => {
    const h = harness({ indexer: false });
    const post = await h.call(
      "/api/sources",
      h.json("POST", { kind: "debrid-library", name: "Mine", config: {} }),
    );
    expect(post.status).toBe(400);
    const id = "builtin:debrid-library";
    expect((await h.call(`/api/sources/${id}`, h.json("PATCH", { name: "x" }))).status).toBe(403);
    expect((await h.call(`/api/sources/${id}`, { method: "DELETE" })).status).toBe(403);
    // its test runs (no account on the Sources page: an empty sample) and is remembered
    const test = await h.call(`/api/sources/${id}/test`, { method: "POST" });
    expect(await test.json()).toMatchObject({ ok: true, results: 0 });
    const list = (await (await h.call("/api/sources")).json()) as Source[];
    expect(list.find((s) => s.id === id)?.lastTest).toMatchObject({ ok: true, results: 0 });
  });

  it("creates sources with encrypted, write-only secrets", async () => {
    const h = harness({ indexer: false });
    const res = await h.call(
      "/api/sources",
      h.json("POST", {
        kind: "torznab",
        name: "Jackett",
        config: { url: "https://jackett.example/torznab", categories: [2000] },
        secret: JACKETT_KEY,
      }),
    );
    expect(res.status).toBe(201);
    const created = (await res.json()) as Source;
    expect(created).toMatchObject({
      kind: "torznab",
      keyHint: "6789",
      hasSecret: true,
      origin: "db",
      readOnly: false,
      position: 0,
    });
    expect(JSON.stringify(created)).not.toContain(JACKETT_KEY);
    const stored = h.repo.sourceStore.sources.get(created.id);
    expect(stored?.secretEnc).not.toContain(JACKETT_KEY);
    expect(await decryptSecret(stored?.secretEnc ?? "", TEST_ENCRYPTION_KEY)).toBe(JACKETT_KEY);

    const addon = (await (
      await h.call(
        "/api/sources",
        h.json("POST", { kind: "stremio-addon", name: "Public", secret: ADDON_URL }),
      )
    ).json()) as Source;
    expect(addon).toMatchObject({ keyHint: "addon.example", position: 1 });
    expect(JSON.stringify(await (await h.call("/api/sources")).json())).not.toContain("s3cr3t");
  });

  it("rejects bad input", async () => {
    const h = harness();
    const post = (body: unknown) => h.call("/api/sources", h.json("POST", body));
    expect((await post({ kind: "learned", name: "x" })).status).toBe(400);
    expect((await post({ kind: "torznab", name: "x", config: { url: "nope" } })).status).toBe(400);
    expect((await post({ kind: "stremio-addon", name: "x", secret: "not a url" })).status).toBe(
      400,
    );
    expect((await post({ kind: "no-such-kind", name: "x" })).status).toBe(400);
  });

  it("patches (keeping, replacing or clearing the secret) and deletes", async () => {
    const h = harness();
    const created = (await (
      await h.call(
        "/api/sources",
        h.json("POST", {
          kind: "torznab",
          name: "J",
          config: { url: "https://j.example/t" },
          secret: JACKETT_KEY,
        }),
      )
    ).json()) as Source;
    const patch = (body: unknown) => h.call(`/api/sources/${created.id}`, h.json("PATCH", body));
    expect((await (await patch({ name: "J2", enabled: false })).json()) as Source).toMatchObject({
      name: "J2",
      enabled: false,
      keyHint: "6789",
    });
    expect(((await (await patch({ secret: "newkey-wxyz" })).json()) as Source).keyHint).toBe(
      "wxyz",
    );
    expect(((await (await patch({ secret: null })).json()) as Source).hasSecret).toBe(false);
    expect((await patch({ config: { url: "ftp://x" } })).status).toBe(400);
    expect(
      (await h.call("/api/sources/builtin:learned", h.json("PATCH", { name: "x" }))).status,
    ).toBe(403);
    expect((await h.call("/api/sources/builtin:learned", { method: "DELETE" })).status).toBe(403);
    expect((await h.call(`/api/sources/${created.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await h.call(`/api/sources/${created.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await patch({ name: "x" })).status).toBe(404);
  });

  it("tests a source with a sample search: counts, latency, sample titles", async () => {
    const h = harness();
    const res = await h.call(`/api/sources/${INDEXER_SOURCE_ID}/test`, { method: "POST" });
    const body = (await res.json()) as SourceTestResult;
    expect(body).toMatchObject({ ok: true, results: 3, withHash: 2, error: null });
    expect(body.sample).toHaveLength(3);
    expect(h.integ.search).toHaveBeenCalledWith(
      expect.objectContaining({ imdbId: "tt0111161" }),
      expect.objectContaining({ type: "movie" }),
      expect.anything(),
    );
  });

  it("tests anime kinds with an anime episode instead of the film", async () => {
    const h = harness();
    for (const kind of ["seadex"]) {
      const created = (await (
        await h.call("/api/sources", h.json("POST", { kind, name: kind }))
      ).json()) as Source;
      await h.call(`/api/sources/${created.id}/test`, { method: "POST" });
      expect(h.integ.search).toHaveBeenLastCalledWith(
        expect.objectContaining({ anilistId: 154587, title: "Sousou no Frieren" }),
        expect.objectContaining({ type: "series", season: 1, episode: 5 }),
        expect.anything(),
      );
    }
  });

  it("tests EZTV with a TV episode instead of the film", async () => {
    const h = harness();
    const created = (await (
      await h.call("/api/sources", h.json("POST", { kind: "eztv", name: "EZTV" }))
    ).json()) as Source;
    await h.call(`/api/sources/${created.id}/test`, { method: "POST" });
    expect(h.integ.search).toHaveBeenLastCalledWith(
      expect.objectContaining({ imdbId: "tt11280740", title: "Severance" }),
      expect.objectContaining({ type: "series", season: 1, episode: 1 }),
      expect.anything(),
    );
  });

  it("reports test failures redacted, and 404s unknown sources", async () => {
    const h = harness();
    h.integ.search.mockRejectedValueOnce(new Error(`HTTP 401 for key ${JACKETT_KEY}`));
    const created = (await (
      await h.call(
        "/api/sources",
        h.json("POST", {
          kind: "torznab",
          name: "J",
          config: { url: "https://j.example/t" },
          secret: JACKETT_KEY,
          enabled: false,
        }),
      )
    ).json()) as Source;
    const body = (await (
      await h.call(`/api/sources/${created.id}/test`, { method: "POST" })
    ).json()) as SourceTestResult;
    expect(body.ok).toBe(false);
    expect(body.error).toBe("HTTP 401 for key ***");
    expect((await h.call("/api/sources/nope/test", { method: "POST" })).status).toBe(404);
  });

  it("hints the host for URL secrets and the last 4 chars otherwise", () => {
    expect(secretHint("stremio-addon", ADDON_URL)).toBe("addon.example");
    expect(secretHint("torznab", "abcdefgh")).toBe("efgh");
  });
});
