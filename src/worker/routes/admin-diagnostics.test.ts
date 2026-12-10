import { describe, expect, it } from "vite-plus/test";
import type { ProvidersReport } from "@shared/diagnostics.ts";
import { encryptSecret } from "../lib/crypto.ts";
import { HttpError } from "../lib/http.ts";
import { API_KEY, harness, seedAccount, TEST_ENCRYPTION_KEY } from "./test-fakes.ts";

const RD_KEY = "rd-secret-key-0002";

interface Seen {
  url: string;
  auth: string | null;
}

/** answers the debrid user calls; every other provider gets a plain 404 */
function debridFetch(seen: Seen[] = []): typeof fetch {
  return async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
    if (url === "https://api.torbox.app/v1/api/user/me") {
      return Response.json({ success: true, data: { plan: 2, email: "a@b.c" } });
    }
    if (url === "https://api.real-debrid.com/rest/1.0/user") {
      return Response.json({ type: "premium", expiration: "2027-01-01T00:00:00.000Z" });
    }
    if (url.startsWith("https://search-api.torbox.app/")) {
      return Response.json({ success: true, data: { torrents: [{ hash: "a".repeat(40) }] } });
    }
    return new Response("not found", { status: 404 });
  };
}

async function report(h: ReturnType<typeof harness>, query = "") {
  const res = await h.call(`/api/diagnostics/providers${query}`);
  return { res, body: (await res.json()) as ProvidersReport };
}

describe("GET /api/diagnostics/providers", () => {
  it("checks every provider, each debrid account and configured source, without secrets", async () => {
    const seen: Seen[] = [];
    const h = harness({ diagnosticsFetch: debridFetch(seen) });
    await seedAccount(h.repo);
    await seedAccount(h.repo, {
      id: "acc2",
      name: "RD",
      provider: "realdebrid",
      apiKeyEnc: await encryptSecret(RD_KEY, TEST_ENCRYPTION_KEY),
    });
    const { res, body } = await report(h);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const by = (name: string) => body.checks.find((c) => c.name === name);
    expect(by("torbox-1")).toMatchObject({ verdict: "ok", detail: "pro plan", group: "debrid" });
    expect(by("realdebrid-2")).toMatchObject({ verdict: "ok", detail: "premium" });
    expect(by("torbox-search")).toMatchObject({ verdict: "ok", keyConfigured: true });
    expect(by("source-1")).toMatchObject({
      label: "Indexer (Torznab)",
      group: "configured",
      verdict: "ok",
      detail: "3 results",
    });
    // the fake providers answer 404: reported, not thrown
    expect(by("cinemeta")).toMatchObject({ verdict: "error", httpStatus: 404 });
    // TMDB_API_KEY is set in the test env; TVDB's is not
    expect(by("tmdb")?.keyConfigured).toBe(true);
    expect(by("tvdb")).toMatchObject({ verdict: "skipped", keyConfigured: false });
    expect(body.subrequests).toBe(seen.length);
    expect(seen.find((s) => s.url.includes("torbox.app/v1"))?.auth).toBe(`Bearer ${API_KEY}`);
    expect(seen.find((s) => s.url.includes("real-debrid"))?.auth).toBe(`Bearer ${RD_KEY}`);
    const text = JSON.stringify(body);
    for (const secret of [API_KEY, RD_KEY, "tmdb-secret", "a@b.c", "indexer.example.com"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("caches and writes nothing", async () => {
    const h = harness({ diagnosticsFetch: debridFetch() });
    await seedAccount(h.repo);
    const before = JSON.stringify([...h.repo.sourceStore.sources.values()]);
    await report(h);
    expect(h.env.kv.puts).toBe(0);
    expect(JSON.stringify([...h.repo.sourceStore.sources.values()])).toBe(before);
    expect(h.integ.search).toHaveBeenCalledTimes(1);
  });

  it("?only= runs just the named checks; an unknown name is a 400", async () => {
    const seen: Seen[] = [];
    const h = harness({ diagnosticsFetch: debridFetch(seen) });
    const { body } = await report(h, "?only=cinemeta,YTS");
    expect(body.checks.map((c) => c.name)).toEqual(["cinemeta", "yts"]);
    expect(seen).toHaveLength(2);
    const bad = await h.call("/api/diagnostics/providers?only=nope");
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toContain("unknown provider nope");
  });

  it("skips TorBox search without a TorBox account", async () => {
    const h = harness({ diagnosticsFetch: debridFetch() });
    const { body } = await report(h, "?only=torbox-search");
    expect(body.checks[0]).toMatchObject({ verdict: "skipped", keyConfigured: false });
  });

  it("reports a configured source's failure without its message (it may name the host)", async () => {
    const h = harness({ diagnosticsFetch: debridFetch() });
    h.integ.search.mockRejectedValueOnce(new Error("indexer.example.com sent an odd answer"));
    const first = await report(h, "?only=source-1");
    expect(first.body.checks[0]).toMatchObject({
      verdict: "bad-data",
      detail: "the search failed",
    });
    h.integ.search.mockRejectedValueOnce(
      new HttpError("Indexer GET indexer.example.com: HTTP 403", { kind: "status", status: 403 }),
    );
    const second = await report(h, "?only=source-1");
    expect(second.body.checks[0]).toMatchObject({ verdict: "blocked", httpStatus: 403 });
    expect(JSON.stringify([first.body, second.body])).not.toContain("indexer.example.com");
  });

  it("checks only enabled sources whose address the admin chose", async () => {
    const h = harness({ diagnosticsFetch: debridFetch() });
    const at = new Date(0).toISOString();
    const base = { position: 1, secretEnc: null, keyHint: null, createdAt: at, updatedAt: at };
    h.repo.sourceStore.sources.set("y1", {
      ...base,
      id: "y1",
      kind: "yts",
      name: "YTS default",
      enabled: true,
      config: {},
    });
    h.repo.sourceStore.sources.set("y2", {
      ...base,
      id: "y2",
      kind: "yts",
      name: "YTS mirror",
      enabled: true,
      config: { url: "https://mirror.example.org" },
    });
    h.repo.sourceStore.sources.set("z1", {
      ...base,
      id: "z1",
      kind: "zilean",
      name: "Off",
      enabled: false,
      config: { url: "https://zilean.example.org" },
    });
    const { body } = await report(h);
    const configured = body.checks.filter((c) => c.group === "configured").map((c) => c.label);
    expect(configured.sort()).toEqual(["Indexer (Torznab)", "YTS mirror (YTS (films))"]);
  });
});
