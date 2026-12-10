import { describe, expect, it } from "vite-plus/test";
import type { InstanceInfo } from "@shared/api.ts";
import { TVDB_PROBE_REQ } from "./admin-instance.ts";
import { harness } from "./test-fakes.ts";

const probe = async (h: ReturnType<typeof harness>) =>
  (await (await h.call("/api/instance/test", { method: "POST" })).json()) as InstanceInfo;

describe("TVDB probe", () => {
  it("resolves a tvdb: id with only the TVDB credentials", async () => {
    const h = harness({ env: { TVDB_API_KEY: "tvdb-key", TVDB_PIN: "4321" } });
    const info = await probe(h);
    expect(info.integrations.tvdb).toEqual({
      configured: true,
      ok: true,
      detail: 'resolved "Breaking Bad"',
    });
    expect(h.integ.metaConfigs).toContainEqual({
      tmdbKey: "",
      tvdbKey: "tvdb-key",
      tvdbPin: "4321",
    });
    expect(h.integ.resolveMeta).toHaveBeenCalledWith(TVDB_PROBE_REQ);
  });

  it("reports a failed lookup without leaking the key", async () => {
    const h = harness({ env: { TVDB_API_KEY: "tvdb-secret-key" } });
    h.integ.resolveMeta.mockImplementation(async (req) => {
      if (req.tvdbId) throw new Error("401 for apikey tvdb-secret-key");
      return null;
    });
    const info = await probe(h);
    expect(info.integrations.tvdb).toEqual({
      configured: true,
      ok: false,
      detail: "401 for apikey ***",
    });
  });

  it("is skipped when TVDB is not configured", async () => {
    const h = harness();
    const info = await probe(h);
    expect(info.integrations.tvdb).toEqual({
      configured: false,
      ok: null,
      detail: "not configured",
    });
    expect(h.integ.resolveMeta).not.toHaveBeenCalledWith(TVDB_PROBE_REQ);
  });
});
