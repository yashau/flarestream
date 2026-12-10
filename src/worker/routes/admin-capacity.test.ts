import { describe, expect, it } from "vite-plus/test";
import {
  ADDON_ACCOUNT_CHOICE_MESSAGE,
  REALDEBRID_MAX_ADDONS_MESSAGE,
  type Addon,
  type DebridAccount,
} from "@shared/api.ts";
import { decryptSecret } from "../lib/crypto.ts";
import { API_KEY, harness, seedAccount, seedAddon, TEST_ENCRYPTION_KEY } from "./test-fakes.ts";

type H = ReturnType<typeof harness>;

async function createAccount(h: H, body: Record<string, unknown>) {
  const res = await h.call("/api/accounts", h.json("POST", { apiKey: API_KEY, ...body }));
  expect(res.status).toBe(201);
  return (await res.json()) as DebridAccount;
}

const addAddon = (h: H, recipient: string, debridAccountId: string) =>
  h.call("/api/addons", h.json("POST", { recipient, debridAccountId }));

const patchAccount = (h: H, id: string, body: Record<string, unknown>) =>
  h.call(`/api/accounts/${id}`, h.json("PATCH", body));

const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

describe("account capacity", () => {
  it("Real-Debrid serves one addon: the second one is refused (409)", async () => {
    const h = harness();
    const rd = await createAccount(h, { name: "Bob RD", provider: "realdebrid" });
    expect(rd.maxAddons).toBe(1);
    expect((await addAddon(h, "Bob", rd.id)).status).toBe(201);
    const second = await addAddon(h, "Carol", rd.id);
    expect(second.status).toBe(409);
    expect(await errorOf(second)).toBe(
      "Bob RD is full (1/1 addons). Raise its limit or give this person their own key.",
    );
    expect(h.repo.addons.size).toBe(1);
  });

  it("TorBox defaults to 1 and takes an owner-set limit", async () => {
    const h = harness();
    expect((await createAccount(h, { name: "TB", provider: "torbox" })).maxAddons).toBe(1);
    expect(h.integ.test).not.toHaveBeenCalled();
    const tb = await createAccount(h, { name: "Family TB", provider: "torbox", maxAddons: 3 });
    expect(tb.maxAddons).toBe(3);
    for (const who of ["A", "B", "C"]) expect((await addAddon(h, who, tb.id)).status).toBe(201);
    const fourth = await addAddon(h, "D", tb.id);
    expect(fourth.status).toBe(409);
    expect(await errorOf(fourth)).toMatch(/^Family TB is full \(3\/3 addons\)/);

    const raised = await patchAccount(h, tb.id, { maxAddons: 4 });
    expect(raised.status).toBe(200);
    expect(await raised.json()).toMatchObject({ maxAddons: 4, addonCount: 3 });
    expect((await addAddon(h, "D", tb.id)).status).toBe(201);
    const list = (await (await h.call("/api/accounts")).json()) as DebridAccount[];
    expect(list.find((a) => a.id === tb.id)).toMatchObject({ maxAddons: 4, addonCount: 4 });
  });

  it("refuses to lower the limit below current usage (409)", async () => {
    const h = harness();
    const tb = await createAccount(h, { name: "TB", provider: "torbox", maxAddons: 3 });
    await addAddon(h, "A", tb.id);
    await addAddon(h, "B", tb.id);
    const res = await patchAccount(h, tb.id, { maxAddons: 1, name: "Renamed" });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toMatch(/used by 2 addons/);
    expect(h.repo.accounts.get(tb.id)).toMatchObject({ maxAddons: 3, name: "TB" });
    expect((await patchAccount(h, tb.id, { maxAddons: 2 })).status).toBe(200);
    expect((await patchAccount(h, "nope", { maxAddons: 2 })).status).toBe(404);
    expect((await patchAccount(h, tb.id, { maxAddons: 0 })).status).toBe(400);
    expect((await patchAccount(h, tb.id, { maxAddons: 101 })).status).toBe(400);
  });

  it("Real-Debrid limits cannot be changed, but name and key can", async () => {
    const h = harness();
    const bad = await h.call(
      "/api/accounts",
      h.json("POST", { name: "RD", provider: "realdebrid", apiKey: API_KEY, maxAddons: 2 }),
    );
    expect(bad.status).toBe(400);
    expect(JSON.stringify(await bad.json())).toContain(REALDEBRID_MAX_ADDONS_MESSAGE);
    const rd = await createAccount(h, { name: "RD", provider: "realdebrid", maxAddons: 1 });

    const res = await patchAccount(h, rd.id, { maxAddons: 3 });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe(REALDEBRID_MAX_ADDONS_MESSAGE);
    expect(h.repo.accounts.get(rd.id)?.maxAddons).toBe(1);

    const newKey = "rd-new-secret-key-9876";
    const ok = await patchAccount(h, rd.id, { name: "RD 2", apiKey: newKey, maxAddons: 1 });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as DebridAccount;
    expect(body).toMatchObject({ name: "RD 2", keyHint: "9876", maxAddons: 1 });
    expect(JSON.stringify(body)).not.toContain(newKey);
    const stored = h.repo.accounts.get(rd.id)?.apiKeyEnc ?? "";
    expect(stored).not.toContain(newKey);
    expect(await decryptSecret(stored, TEST_ENCRYPTION_KEY)).toBe(newKey);
  });

  it("moving an addon respects the target account's capacity", async () => {
    const h = harness();
    const addon = await seedAddon(h.repo);
    await seedAccount(h.repo, { id: "rd", name: "Bob RD", provider: "realdebrid", maxAddons: 1 });
    await seedAddon(h.repo, { id: "bob", token: "b".repeat(43), debridAccountId: "rd" });
    const res = await h.call(`/api/addons/${addon.id}`, h.json("PATCH", { debridAccountId: "rd" }));
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toMatch(/^Bob RD is full \(1\/1 addons\)/);
    expect(h.repo.addons.get(addon.id)?.debridAccountId).toBe("acc1");

    // editing an addon on a full account (same account) is fine
    const same = await h.call(
      `/api/addons/bob`,
      h.json("PATCH", { note: "hi", debridAccountId: "rd" }),
    );
    expect(same.status).toBe(200);
    await seedAccount(h.repo, { id: "tb2", name: "Spare", maxAddons: 1 });
    const moved = await h.call(`/api/addons/bob`, h.json("PATCH", { debridAccountId: "tb2" }));
    expect(((await moved.json()) as Addon).debridAccountId).toBe("tb2");
  });
});

describe("addon with a new account", () => {
  it("creates a dedicated account and the addon together", async () => {
    const h = harness();
    const res = await h.call(
      "/api/addons",
      h.json("POST", { recipient: "Dave", newAccount: { provider: "torbox", apiKey: API_KEY } }),
    );
    expect(res.status).toBe(201);
    const addon = (await res.json()) as Addon;
    const acc = h.repo.accounts.get(addon.debridAccountId);
    expect(acc).toMatchObject({ name: "Dave · TorBox", provider: "torbox", maxAddons: 1 });
    expect(await decryptSecret(acc?.apiKeyEnc ?? "", TEST_ENCRYPTION_KEY)).toBe(API_KEY);

    const rd = await h.call(
      "/api/addons",
      h.json("POST", {
        recipient: "Erin",
        newAccount: { provider: "realdebrid", apiKey: API_KEY, name: "Erin's RD" },
      }),
    );
    const rdAddon = (await rd.json()) as Addon;
    expect(h.repo.accounts.get(rdAddon.debridAccountId)).toMatchObject({
      name: "Erin's RD",
      maxAddons: 1,
    });
    const named = await h.call(
      "/api/addons",
      h.json("POST", {
        recipient: "Finn",
        newAccount: { provider: "realdebrid", apiKey: API_KEY },
      }),
    );
    const namedAddon = (await named.json()) as Addon;
    expect(h.repo.accounts.get(namedAddon.debridAccountId)?.name).toBe("Finn · Real-Debrid");
    expect(h.repo.accounts.size).toBe(3);
    expect(h.repo.addons.size).toBe(3);
  });

  it("leaves nothing behind when the addon cannot be created", async () => {
    const h = harness();
    const newAccount = { provider: "torbox", apiKey: API_KEY };
    const badTpl = await h.call(
      "/api/addons",
      h.json("POST", { recipient: "Dave", newAccount, templateId: "zzz" }),
    );
    expect(badTpl.status).toBe(400);

    h.repo.insertAccountWithAddon = () => Promise.reject(new Error("D1: write failed"));
    const failed = await h.call("/api/addons", h.json("POST", { recipient: "Dave", newAccount }));
    expect(failed.status).toBe(500);

    const noKey = harness({ env: { ENCRYPTION_KEY: undefined } });
    const res = await noKey.call(
      "/api/addons",
      noKey.json("POST", { recipient: "Dave", newAccount }),
    );
    expect(res.status).toBe(500);
    for (const repo of [h.repo, noKey.repo]) {
      expect(repo.accounts.size).toBe(0);
      expect(repo.addons.size).toBe(0);
    }
  });

  it("the in-memory repo is all-or-nothing too", async () => {
    const h = harness();
    const taken = await seedAddon(h.repo);
    const acc = await seedAccount(h.repo, { id: "fresh" });
    h.repo.accounts.delete("fresh");
    await expect(h.repo.insertAccountWithAddon(acc, { ...taken, id: "other" })).rejects.toThrow(
      /UNIQUE/,
    );
    expect(h.repo.accounts.has("fresh")).toBe(false);
  });

  it("requires exactly one of debridAccountId / newAccount", async () => {
    const h = harness();
    await seedAccount(h.repo);
    const newAccount = { provider: "torbox", apiKey: API_KEY };
    for (const body of [
      { recipient: "X" },
      { recipient: "X", debridAccountId: "acc1", newAccount },
    ]) {
      const res = await h.call("/api/addons", h.json("POST", body));
      expect(res.status).toBe(400);
      expect(JSON.stringify(await res.json())).toContain(ADDON_ACCOUNT_CHOICE_MESSAGE);
    }
    const badKey = await h.call(
      "/api/addons",
      h.json("POST", { recipient: "X", newAccount: { provider: "torbox", apiKey: "short" } }),
    );
    expect(badKey.status).toBe(400);
    expect(h.repo.addons.size).toBe(0);
    expect(h.repo.accounts.size).toBe(1);
  });
});
