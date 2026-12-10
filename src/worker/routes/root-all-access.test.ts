/**
 * The root admin always has all access: its addons may use every debrid account, whoever
 * owns it, without grants (when created, moved and on every stream request); nobody can
 * narrow that (its grants are not editable); and it manages every account.
 */
import { describe, expect, it } from "vite-plus/test";
import { ROOT_PROTECTED_CODE, type Addon, type ApiError, type UsableAccount } from "@shared/api.ts";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import type { StremioStream } from "../core/types.ts";
import { BOOTSTRAP_USER_ID } from "../db/user-store.ts";
import { API_KEY, seedAccount, seedAddon, TEST_ORIGIN } from "./test-fakes.ts";
import { ADMIN, seedUser, world, type Who } from "./test-users.ts";

const CAROL = "carol@example.com";
const NEW_ADDON = { recipient: "Me", filters: DEFAULT_FILTERS };

async function setup() {
  const h = await world();
  await seedUser(h.repo, "u-c", CAROL, "admin");
  await seedAccount(h.repo, { id: "acc-c", name: "acc-c", ownerUserId: "u-c" });
  const send = (who: Who, path: string, method: string, body?: unknown) =>
    h.as(who, path, body === undefined ? { method } : h.json(method, body));
  return { h, send };
}

const playable = (list: StremioStream[]) => list.filter((s) => s.url?.includes("/play/"));

describe("the root admin uses every debrid account", () => {
  it("its addon streams through another admin's account with no grant", async () => {
    const { h } = await setup();
    expect(await h.repo.listGrants()).toEqual([]);
    const addon = await seedAddon(h.repo, {
      id: "addon-root",
      token: "tok_root_rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr",
      debridAccountId: "acc-c",
      ownerUserId: BOOTSTRAP_USER_ID,
    });
    const res = await h.call(`/u/${addon.token}/stream/movie/tt0903747.json`, {}, TEST_ORIGIN);
    expect(res.status).toBe(200);
    const streams = ((await res.json()) as { streams: StremioStream[] }).streams;
    expect(playable(streams).length).toBeGreaterThan(0);
    expect(h.integ.debridKeys).toContain(API_KEY);
    const listed = (await (await h.as(ADMIN, "/api/addons/addon-root")).json()) as Addon;
    expect(listed.accountUsable).toBe(true);
  });

  it("puts its addons on any account, a user's included; another admin cannot", async () => {
    const { send } = await setup();
    const onCarols = await send(ADMIN, "/api/addons", "POST", {
      ...NEW_ADDON,
      debridAccountId: "acc-c",
    });
    expect(onCarols.status).toBe(201);
    const onBobs = await send(ADMIN, "/api/addons", "POST", {
      ...NEW_ADDON,
      debridAccountId: "acc-b",
    });
    expect(onBobs.status).toBe(201);
    // the moved addon too
    const moved = await send(ADMIN, `/api/addons/${((await onBobs.json()) as Addon).id}`, "PATCH", {
      debridAccountId: "acc-a",
    });
    expect(moved.status).toBe(200);
    // an ordinary admin still needs a grant
    const carolOnBobs = await send(CAROL, "/api/addons", "POST", {
      ...NEW_ADDON,
      debridAccountId: "acc-b",
    });
    expect(carolOnBobs.status).toBe(400);
  });

  it("lists every account as usable for the root", async () => {
    const { h, send } = await setup();
    const usable = (await (
      await send(ADMIN, `/api/accounts/usable?userId=${BOOTSTRAP_USER_ID}`, "GET")
    ).json()) as UsableAccount[];
    expect(usable.map((a) => a.id).sort()).toEqual([...h.repo.accounts.keys()].sort());
    expect(usable.find((a) => a.id === "acc-c")?.access).toBe("granted");
    expect(usable.find((a) => a.id === "acc-admin")?.access).toBe("own");
  });
});

describe("nobody narrows the root's access", () => {
  for (const who of [CAROL, ADMIN]) {
    it(`its grants cannot be edited (${who === ADMIN ? "by the root" : "by another admin"})`, async () => {
      const { h, send } = await setup();
      for (const grants of [["acc-c"], []]) {
        const res = await send(who, `/api/users/${BOOTSTRAP_USER_ID}`, "PATCH", { grants });
        expect(res.status).toBe(409);
        const body = (await res.json()) as ApiError;
        expect(body.code).toBe(ROOT_PROTECTED_CODE);
        expect(body.error).toBe(
          "the root admin cannot be given or denied grants: it may use every debrid account",
        );
      }
      expect(await h.repo.listGrants()).toEqual([]);
    });
  }
});

describe("the root manages every account", () => {
  it("edits, tests, cleans up and deletes accounts of other admins and users", async () => {
    const { h, send } = await setup();
    expect((await send(ADMIN, "/api/accounts/acc-c", "PATCH", { name: "C2" })).status).toBe(200);
    expect(h.repo.accounts.get("acc-c")?.name).toBe("C2");
    expect((await send(ADMIN, "/api/accounts/acc-b", "PATCH", { maxAddons: 2 })).status).toBe(200);
    expect((await send(ADMIN, "/api/accounts/acc-c/test", "POST")).status).toBe(200);
    expect((await send(ADMIN, "/api/accounts/acc-c/cleanup/settings", "GET")).status).toBe(200);
    expect((await send(ADMIN, "/api/accounts/acc-c", "DELETE")).status).toBe(200);
    expect(h.repo.accounts.has("acc-c")).toBe(false);
  });
});
