import { describe, expect, it, vi } from "vite-plus/test";
import type {
  Addon,
  AddonStats,
  DebridAccount,
  InstanceInfo,
  PreviewResult,
  Template,
} from "@shared/api.ts";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { decryptSecret } from "../lib/crypto.ts";
import { API_KEY, harness, seedAddon, T0, TEST_ENCRYPTION_KEY } from "./test-fakes.ts";

const LOCAL = "http://localhost:8787";

const BUILTIN: Template = {
  id: "preset:4k",
  name: "4K",
  description: "UHD only",
  filters: { ...DEFAULT_FILTERS, resolutions: ["2160p"] },
  builtin: true,
  createdAt: null,
  updatedAt: null,
};

describe("admin auth + errors", () => {
  it("requires Access outside localhost and returns JSON 404 for unknown routes", async () => {
    const h = harness();
    const res = await h.call("/api/accounts", {}, "https://flare.example.com");
    expect(res.status).toBe(403);
    const missing = await h.call("/api/nope");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not found" });
  });

  it("hides internal errors behind a generic 500", async () => {
    const h = harness();
    h.repo.listAccounts = () => Promise.reject(new Error("D1 exploded: secret detail"));
    const res = await h.call("/api/accounts");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal error" });
  });
});

describe("accounts", () => {
  it("creates (encrypted), lists, tests and deletes", async () => {
    const h = harness();
    const created = await h.call(
      "/api/accounts",
      h.json("POST", { name: "TorBox", provider: "torbox", apiKey: API_KEY }),
    );
    expect(created.status).toBe(201);
    const acc = (await created.json()) as DebridAccount;
    expect(acc).toMatchObject({
      name: "TorBox",
      provider: "torbox",
      keyHint: "0001",
      addonCount: 0,
    });
    expect(JSON.stringify(acc)).not.toContain(API_KEY);
    const stored = h.repo.accounts.get(acc.id);
    expect(stored?.apiKeyEnc).not.toContain(API_KEY);
    expect(await decryptSecret(stored?.apiKeyEnc ?? "", TEST_ENCRYPTION_KEY)).toBe(API_KEY);

    const list = (await (await h.call("/api/accounts")).json()) as DebridAccount[];
    expect(list.map((a) => a.id)).toEqual([acc.id]);

    const tested = await h.call(`/api/accounts/${acc.id}/test`, { method: "POST" });
    expect(await tested.json()).toEqual({ ok: true, detail: "pro plan" });
    expect(h.integ.debridKeys).toEqual([API_KEY]);

    const del = await h.call(`/api/accounts/${acc.id}`, { method: "DELETE" });
    expect(await del.json()).toEqual({ ok: true });
    expect((await h.call(`/api/accounts/${acc.id}`, { method: "DELETE" })).status).toBe(404);
  });

  it("validates the body", async () => {
    const h = harness();
    const bad = await h.call("/api/accounts", h.json("POST", { name: "", provider: "x" }));
    expect(bad.status).toBe(400);
    const body = (await bad.json()) as { error: string; issues: unknown[] };
    expect(body.error).toBe("validation failed");
    expect(body.issues.length).toBeGreaterThan(0);
    const notJson = await h.call("/api/accounts", { method: "POST", body: "{" });
    expect(await notJson.json()).toEqual({ error: "invalid JSON body" });
  });

  it("refuses to delete an account used by an addon (409)", async () => {
    const h = harness();
    await seedAddon(h.repo);
    const res = await h.call("/api/accounts/acc1", { method: "DELETE" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "account is used by 1 addon" });
  });

  it("reports a missing ENCRYPTION_KEY clearly", async () => {
    const h = harness({ env: { ENCRYPTION_KEY: undefined } });
    const res = await h.call(
      "/api/accounts",
      h.json("POST", { name: "RD", provider: "realdebrid", apiKey: API_KEY }),
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toMatch(/ENCRYPTION_KEY is not set/);
  });
});

describe("templates", () => {
  it("lists builtins first and protects them", async () => {
    const h = harness({ deps: { builtinTemplates: [BUILTIN] } });
    const input = { name: "Mine", description: "", filters: DEFAULT_FILTERS };
    const created = await h.call("/api/templates", h.json("POST", input));
    expect(created.status).toBe(201);
    const mine = (await created.json()) as Template;
    expect(mine.builtin).toBe(false);

    const list = (await (await h.call("/api/templates")).json()) as Template[];
    expect(list.map((t) => [t.id, t.builtin])).toEqual([
      ["preset:4k", true],
      [mine.id, false],
    ]);

    expect((await h.call("/api/templates/preset:4k", h.json("PUT", input))).status).toBe(403);
    expect((await h.call("/api/templates/preset:4k", { method: "DELETE" })).status).toBe(403);

    const upd = await h.call(`/api/templates/${mine.id}`, h.json("PUT", { ...input, name: "New" }));
    expect(((await upd.json()) as Template).name).toBe("New");
    expect((await h.call(`/api/templates/${mine.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await h.call(`/api/templates/${mine.id}`, { method: "DELETE" })).status).toBe(404);
  });

  it("rejects invalid filters", async () => {
    const h = harness();
    const res = await h.call(
      "/api/templates",
      h.json("POST", {
        name: "x",
        description: "",
        filters: { ...DEFAULT_FILTERS, resolutions: [] },
      }),
    );
    expect(res.status).toBe(400);
  });
});

describe("addons", () => {
  it("creates from a builtin template with computed urls", async () => {
    const h = harness({ deps: { builtinTemplates: [BUILTIN] } });
    await seedAddon(h.repo, { id: "other", token: "t".repeat(43) });
    const res = await h.call(
      "/api/addons",
      h.json("POST", { recipient: "Carol", debridAccountId: "acc1", templateId: "preset:4k" }),
    );
    expect(res.status).toBe(201);
    const a = (await res.json()) as Addon;
    expect(a).toMatchObject({ name: "FlareStream", recipient: "Carol", enabled: true });
    expect(a.filters.resolutions).toEqual(["2160p"]);
    const token = h.repo.addons.get(a.id)?.token ?? "";
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.manifestUrl).toBe(`${LOCAL}/u/${token}/manifest.json`);
    expect(a.stremioUrl).toBe(`stremio://localhost:8787/u/${token}/manifest.json`);
    expect(a.pageUrl).toBe(`${LOCAL}/u/${token}`);
    expect(a.stats).toEqual({ installs: 0, searches: 0, plays: 0, errors: 0 });
  });

  it("rejects unknown accounts/templates and invalid bodies", async () => {
    const h = harness();
    await seedAddon(h.repo);
    const noAcc = await h.call(
      "/api/addons",
      h.json("POST", { recipient: "X", debridAccountId: "nope" }),
    );
    expect(await noAcc.json()).toEqual({ error: "unknown debrid account" });
    const noTpl = await h.call(
      "/api/addons",
      h.json("POST", { recipient: "X", debridAccountId: "acc1", templateId: "zzz" }),
    );
    expect(await noTpl.json()).toEqual({ error: "unknown template" });
    const bad = await h.call("/api/addons", h.json("POST", { debridAccountId: "acc1" }));
    expect(bad.status).toBe(400);
    const id = [...h.repo.addons.keys()][0];
    const badPatch = await h.call(`/api/addons/${id}`, h.json("PATCH", { enabled: "yes" }));
    expect(badPatch.status).toBe(400);
  });

  it("lists with 30-day stats, patches, rotates and deletes", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const day = 86_400_000;
    await h.repo.insertEvent({
      addonId: addon.id,
      kind: "play",
      at: new Date(T0 - day).toISOString(),
    });
    await h.repo.insertEvent({ addonId: addon.id, kind: "search", at: new Date(T0).toISOString() });
    await h.repo.insertEvent({
      addonId: addon.id,
      kind: "search",
      at: new Date(T0 - 40 * day).toISOString(),
    });

    const list = (await (await h.call("/api/addons")).json()) as Addon[];
    expect(list[0]?.stats).toEqual({ installs: 0, searches: 1, plays: 1, errors: 0 });

    const patched = await h.call(
      `/api/addons/${addon.id}`,
      h.json("PATCH", { enabled: false, note: "hi" }),
    );
    expect(await patched.json()).toMatchObject({ enabled: false, note: "hi", recipient: "Alice" });

    const rotated = (await (
      await h.call(`/api/addons/${addon.id}/rotate-token`, { method: "POST" })
    ).json()) as Addon;
    expect(rotated.manifestUrl).not.toContain(addon.token);
    expect(await h.repo.getAddonByToken(addon.token)).toBeNull();

    expect((await h.call(`/api/addons/${addon.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await h.call(`/api/addons/${addon.id}`)).status).toBe(404);
  });

  it("returns stats with daily buckets", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await h.repo.insertEvent({
      addonId: addon.id,
      kind: "play",
      at: new Date(T0).toISOString(),
      mediaType: "movie",
      detail: "Movie.2024.1080p",
    });
    await h.repo.insertEvent({
      addonId: addon.id,
      kind: "error",
      at: new Date(T0).toISOString(),
      detail: "x",
    });
    const res = (await (await h.call(`/api/addons/${addon.id}/stats?days=7`)).json()) as AddonStats;
    expect(res.days).toBe(7);
    expect(res.daily).toHaveLength(7);
    expect(res.daily.at(-1)).toEqual({ date: "2026-12-10", searches: 0, plays: 1, errors: 1 });
    expect(res.daily[0]?.date).toBe("2026-12-04");
    expect(res.totals).toEqual({ installs: 0, searches: 0, plays: 1, errors: 1 });
    expect(res.recentPlays[0]?.release).toBe("Movie.2024.1080p");
    expect(res.recentErrors).toEqual([{ at: new Date(T0).toISOString(), detail: "x" }]);
    expect((await h.call(`/api/addons/${addon.id}/stats?days=0`)).status).toBe(400);
  });

  it("previews what the addon would return (bypassing the cache)", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    const res = await h.call(`/api/addons/${addon.id}/preview?type=series&id=tt0903747:1:2`);
    const body = (await res.json()) as PreviewResult;
    expect(body).toMatchObject({ id: "tt0903747:1:2", title: "Breaking Bad", totalFound: 3 });
    expect(body.streams.map((s) => [s.release, s.cached, s.sizeBytes])).toEqual([
      ["Breaking.Bad.S01E02.2160p.WEB-DL", true, 5],
      ["Breaking.Bad.S01E02.1080p.WEB-DL", true, 5],
    ]);
    expect(h.env.kv.store.size).toBe(0);
    expect(h.repo.events).toHaveLength(0);
    expect((await h.call(`/api/addons/${addon.id}/preview?type=series`)).status).toBe(400);
  });
});

describe("instance", () => {
  it("reports user and configured integrations", async () => {
    const h = harness();
    const info = (await (await h.call("/api/instance")).json()) as InstanceInfo;
    expect(info.user).toBe("dev@localhost");
    expect(Object.keys(info.integrations)).toEqual([
      "tmdb",
      "imdb",
      "tvdb",
      "mal",
      "fanart",
      "mdblist",
    ]);
    expect(info.integrations.tmdb).toEqual({ configured: true, ok: null, detail: "configured" });
    expect(info.integrations.imdb.configured).toBe(true);
    expect(info.integrations.tvdb.configured).toBe(false);
    expect(info.integrations.mal).toEqual({
      configured: false,
      ok: null,
      detail: "not configured (keyless fallback)",
    });
  });

  it("flags the optional browse keys as configured without probing them", async () => {
    const h = harness({
      env: { MAL_CLIENT_ID: "mal-id-1", FANART_API_KEY: " ", MDBLIST_API_KEY: "mdb-key-1" },
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const res = await h.call("/api/instance/test", { method: "POST" });
    const info = (await res.json()) as InstanceInfo;
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    expect(info.integrations.mal).toEqual({ configured: true, ok: null, detail: "configured" });
    expect(info.integrations.fanart?.configured).toBe(false);
    expect(info.integrations.mdblist).toEqual({
      configured: true,
      ok: null,
      detail: "configured",
    });
  });

  it("probes integrations without leaking secrets", async () => {
    const h = harness();
    const ok = (await (
      await h.call("/api/instance/test", { method: "POST" })
    ).json()) as InstanceInfo;
    expect(ok.integrations.tmdb).toEqual({
      configured: true,
      ok: true,
      detail: 'resolved "Breaking Bad"',
    });
    expect(ok.integrations.imdb.ok).toBe(true);
    expect(Object.keys(ok.integrations)).toEqual([
      "tmdb",
      "imdb",
      "tvdb",
      "mal",
      "fanart",
      "mdblist",
    ]);
    h.integ.resolveMeta.mockRejectedValueOnce(new Error("401 for api_key tmdb-secret"));
    const failed = (await (
      await h.call("/api/instance/test", { method: "POST" })
    ).json()) as InstanceInfo;
    expect(failed.integrations.tmdb).toEqual({
      configured: true,
      ok: false,
      detail: "401 for api_key ***",
    });
  });
});
