import { describe, expect, it, vi } from "vite-plus/test";
import { MemoryRepo } from "../db/memory-repo.ts";
import type { SourceRecord } from "../db/source-store.ts";
import type { AppEnv } from "../lib/env.ts";
import { DAILY_CRON, IMPORT_CRON, runScheduled } from "../scheduled.ts";
import { runSourceImports, SOURCE_IMPORTERS, type SourceImporter } from "./importers.ts";

const T = "2026-12-10T00:00:00.000Z";
const env = { GITHUB_TOKEN: "ghp_secret-token-value" } as AppEnv;
const record = (id: string, kind: SourceRecord["kind"], enabled: boolean): SourceRecord => ({
  id,
  kind,
  name: id,
  enabled,
  position: 0,
  config: {},
  secretEnc: null,
  keyHint: null,
  createdAt: T,
  updatedAt: T,
});

describe("source imports", () => {
  it("only kinds that need a background import register one (DMM hash lists)", () => {
    expect(Object.keys(SOURCE_IMPORTERS)).toEqual(["dmm"]);
  });

  it("run only for kinds with an enabled source; a failure doesn't stop the rest", async () => {
    const repo = new MemoryRepo();
    await repo.insertSource(record("a", "torznab", false));
    await repo.insertSource(record("b", "stremio-addon", true));
    await repo.insertSource(record("c", "debrid-library", true));
    const torznab = vi.fn<SourceImporter>(async () => {});
    const addon = vi.fn<SourceImporter>(async () => {
      throw new Error(`HTTP 401 with ${env.GITHUB_TOKEN}`);
    });
    const library = vi.fn<SourceImporter>(async () => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const ran = await runSourceImports(
      { env, repo, now: 0 },
      { torznab, "stremio-addon": addon, "debrid-library": library },
    );
    expect(ran).toEqual(["stremio-addon", "debrid-library"]);
    expect(torznab).not.toHaveBeenCalled();
    expect(library).toHaveBeenCalledOnce();
    const logged = log.mock.calls.flat().join("\n");
    expect(logged).toContain("import: stremio-addon failed: HTTP 401 with ***");
    expect(logged).not.toContain(env.GITHUB_TOKEN);
    log.mockRestore();
  });

  it("the cron dispatcher sends the frequent cron to imports and the daily one to retention", async () => {
    const repo = new MemoryRepo();
    await repo.insertSource(record("b", "stremio-addon", true));
    const addon = vi.fn<SourceImporter>(async () => {});
    const retention = vi.spyOn(repo, "deleteEventsBefore");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await runScheduled(IMPORT_CRON, env, repo, 0, { "stremio-addon": addon });
    expect(addon).toHaveBeenCalledOnce();
    expect(retention).not.toHaveBeenCalled();
    await runScheduled(DAILY_CRON, env, repo, Date.parse(T), { "stremio-addon": addon });
    expect(addon).toHaveBeenCalledOnce();
    expect(retention).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
