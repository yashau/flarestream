/**
 * AddonRecord.sourcesStamp (the stream pool key's view of the configured sources) on both
 * repos: it moves on every change a search would see, even when updated_at does not.
 */
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { describe, expect, it } from "vite-plus/test";
import { D1Repo } from "./d1-repo.ts";
import { MemoryRepo } from "./memory-repo.ts";
import type { Repo } from "./repo.ts";
import type { SourceRecord } from "./source-store.ts";
import { adapter, freshDb } from "./sqlite-test.ts";

const T0 = "2026-12-10T10:00:00.000Z";
const T1 = "2026-12-10T11:00:00.000Z";

const src = (over: Partial<SourceRecord> = {}): SourceRecord => ({
  id: "s1",
  kind: "torznab",
  name: "Indexer",
  enabled: true,
  position: 0,
  config: { url: "https://indexer.example.com/torznab" },
  secretEnc: null,
  keyHint: null,
  createdAt: T0,
  updatedAt: T0,
  ...over,
});

async function seeded(repo: Repo): Promise<() => Promise<string | null | undefined>> {
  await repo.insertAccount({
    id: "acc1",
    name: "TorBox",
    provider: "torbox",
    apiKeyEnc: "enc",
    keyHint: "abcd",
    createdAt: T0,
    maxAddons: 2,
    ownerUserId: "bootstrap",
  });
  await repo.insertAddon({
    id: "ad1",
    token: "tok1",
    name: "FlareStream",
    recipient: "Alice",
    note: "",
    enabled: true,
    debridAccountId: "acc1",
    templateId: null,
    filters: DEFAULT_FILTERS,
    createdAt: T0,
    updatedAt: T0,
    lastSeenAt: null,
    ownerUserId: "bootstrap",
  });
  return async () => (await repo.getAddonByToken("tok1"))?.sourcesStamp;
}

const repos: [string, () => Repo][] = [
  ["D1", () => new D1Repo(adapter(freshDb()))],
  ["memory", () => new MemoryRepo()],
];

describe.each(repos)("sources stamp (%s)", (_name, make) => {
  it("moves on every change a search sees, whatever updated_at does", async () => {
    const repo = make();
    const stamp = await seeded(repo);
    await repo.insertSource(src());
    await repo.insertSource(src({ id: "s2", name: "Newest", updatedAt: T1 }));
    const seen = [await stamp()];
    // edited within the same instant (updated_at unchanged)
    await repo.updateSource(src({ config: { url: "https://other-indexer.example.com/api" } }));
    seen.push(await stamp());
    // edited by an isolate whose clock is behind: updated_at below the newest source's
    await repo.updateSource(src({ enabled: false, updatedAt: "2026-12-10T10:30:00.000Z" }));
    seen.push(await stamp());
    // one removed and another added, same count, the newest source unchanged
    await repo.deleteSource("s1");
    await repo.insertSource(src({ id: "s3" }));
    seen.push(await stamp());
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("does not move when only an admin test result is recorded", async () => {
    const repo = make();
    const stamp = await seeded(repo);
    await repo.insertSource(src());
    const before = await stamp();
    const test = { ok: true, results: 3, withHash: 2, latencyMs: 40, error: null, sample: [] };
    expect(await repo.setSourceLastTest("s1", { ...test, at: T1 })).toBe(true);
    expect(await stamp()).toBe(before);
  });
});

describe("sources stamp before migration 0012 is applied", () => {
  it("still reads addons (the count and newest edit) instead of failing every request", async () => {
    // the schema of then: no revision counter (0012) and no owners (0016), rows written raw
    const db = freshDb("0012");
    db.exec(`INSERT INTO debrid_accounts (id, name, provider, api_key_enc, key_hint, created_at)
      VALUES ('acc1', 'TorBox', 'torbox', 'enc', 'abcd', '${T0}')`);
    db.exec(`INSERT INTO addons (id, token, name, recipient, debrid_account_id, filters, created_at, updated_at)
      VALUES ('ad1', 'tok1', 'FlareStream', 'Alice', 'acc1', '{}', '${T0}', '${T0}')`);
    const repo = new D1Repo(adapter(db));
    const stamp = async () => (await repo.getAddonByToken("tok1"))?.sourcesStamp;
    expect(await stamp()).toBe("0|");
    // before 0016 every addon reads as the bootstrap admin's, its account usable as before
    expect((await repo.getAddonByToken("tok1"))?.ownerUserId).toBe("bootstrap");
    expect((await repo.getUsableAccount("bootstrap", "acc1"))?.id).toBe("acc1");
    await repo.insertSource(src());
    expect(await stamp()).toBe(`1|${T0}`);
  });
});
