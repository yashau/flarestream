/**
 * The /api authorization matrix: unknown email vs user vs other user vs admin vs service
 * token, over every registered route.
 */
import { describe, expect, it } from "vite-plus/test";
import {
  ADMIN_ONLY_CODE,
  NO_ACCESS_CODE,
  type Addon,
  type ApiError,
  type DebridAccount,
  type Template,
} from "@shared/api.ts";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { ADMIN, ALICE, SERVICE, UNKNOWN, world, type Who } from "./test-users.ts";

type World = Awaited<ReturnType<typeof world>>;

/** every /api route the app registered (middleware entries are method ALL) */
function apiRoutes(h: World): { method: string; path: string }[] {
  const seen = new Set<string>();
  const out: { method: string; path: string }[] = [];
  for (const r of h.app.routes) {
    if (r.method === "ALL" || !r.path.startsWith("/api/")) continue;
    const path = r.path.replace(/:(\w+)\??/g, "x").replace(/\/\*$/, "");
    const key = `${r.method} ${path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ method: r.method, path });
  }
  return out;
}

/** routes only admins reach */
const ADMIN_ONLY =
  /^\/api\/(instance|sources|diagnostics|warmup|users)(\/|$)|\/cleanup(\/|$)|\/library-mapping$|\/anime-meta$/;

async function send(h: World, who: Who, method: string, path: string) {
  const init: RequestInit = method === "GET" || method === "HEAD" ? { method } : h.json(method, {});
  return h.as(who, path, init);
}

describe("every /api route", () => {
  it("answers an authenticated but unknown email with the no-access 403", async () => {
    const h = await world();
    const routes = apiRoutes(h);
    expect(routes.length).toBeGreaterThan(30);
    expect(routes).toEqual(
      expect.arrayContaining([
        { method: "GET", path: "/api/me" },
        { method: "GET", path: "/api/health" },
        { method: "GET", path: "/api/users" },
        { method: "GET", path: "/api/addons" },
      ]),
    );
    for (const { method, path } of routes) {
      const res = await send(h, UNKNOWN, method, path);
      expect([method, path, res.status]).toEqual([method, path, 403]);
      expect(((await res.json()) as ApiError).code).toBe(NO_ACCESS_CODE);
    }
  });

  it("keeps the instance-wide areas to admins and service tokens", async () => {
    const h = await world();
    const adminOnly = apiRoutes(h).filter((r) => ADMIN_ONLY.test(r.path));
    expect(adminOnly.length).toBeGreaterThan(10);
    for (const { method, path } of adminOnly) {
      const res = await send(h, ALICE, method, path);
      expect([method, path, res.status]).toEqual([method, path, 403]);
      expect(((await res.json()) as ApiError).code).toBe(ADMIN_ONLY_CODE);
      for (const who of [ADMIN, SERVICE]) {
        const ok = await send(h, who, method, path);
        const body = (await ok.json().catch(() => ({}))) as ApiError;
        expect([method, path, body.code]).not.toEqual([method, path, ADMIN_ONLY_CODE]);
        expect([method, path, body.code]).not.toEqual([method, path, NO_ACCESS_CODE]);
      }
    }
  });

  it("lets a user reach every per-user route", async () => {
    const h = await world();
    for (const { method, path } of apiRoutes(h).filter((r) => !ADMIN_ONLY.test(r.path))) {
      const res = await send(h, ALICE, method, path);
      expect([method, path, res.status === 403]).toEqual([method, path, false]);
    }
  });
});

describe("per-user rows", () => {
  it("a user lists only their own addons, templates and accounts", async () => {
    const h = await world();
    const addons = (await (await h.as(ALICE, "/api/addons")).json()) as Addon[];
    expect(addons.map((a) => a.id)).toEqual(["addon-a"]);
    expect(addons[0]?.owner).toEqual({ id: "u-a", email: ALICE, nickname: "Alice" });
    const templates = (await (await h.as(ALICE, "/api/templates")).json()) as Template[];
    expect(templates.map((t) => t.id)).toEqual(["t-a"]);
    const accounts = (await (await h.as(ALICE, "/api/accounts")).json()) as DebridAccount[];
    expect(accounts.map((a) => a.id)).toEqual(["acc-a"]);
    expect((await h.as(ALICE, "/api/addons?owner=u-b")).status).toBe(403);
    expect((await h.as(ALICE, "/api/addons?owner=u-a")).status).toBe(200);
  });

  it("an admin lists everyone's, with owners, and filters by owner", async () => {
    const h = await world();
    const all = (await (await h.as(ADMIN, "/api/addons")).json()) as Addon[];
    expect(all.map((a) => [a.id, a.owner?.nickname, a.owner?.email])).toEqual([
      ["addon-a", "Alice", ALICE],
      ["addon-b", "Bob", "bob@example.com"],
    ]);
    const bobs = (await (await h.as(ADMIN, "/api/addons?owner=u-b")).json()) as Addon[];
    expect(bobs.map((a) => a.id)).toEqual(["addon-b"]);
    const one = (await (await h.as(ADMIN, "/api/addons/addon-a")).json()) as Addon;
    expect(one.owner).toEqual({ id: "u-a", email: ALICE, nickname: "Alice" });
    const ts = (await (await h.as(ADMIN, "/api/templates?owner=u-b")).json()) as Template[];
    expect(ts.map((t) => t.id)).toEqual(["t-b"]);
    const accs = (await (await h.as(SERVICE, "/api/accounts?owner=u-a")).json()) as DebridAccount[];
    expect(accs.map((a) => a.id)).toEqual(["acc-a"]);
  });

  it("another user's rows are a 404 to a user, and editable by an admin", async () => {
    const h = await world();
    const otherRows: [string, string, unknown?][] = [
      ["GET", "/api/addons/addon-b"],
      ["PATCH", "/api/addons/addon-b", { note: "x" }],
      ["DELETE", "/api/addons/addon-b"],
      ["POST", "/api/addons/addon-b/rotate-token"],
      ["GET", "/api/addons/addon-b/stats"],
      ["GET", "/api/addons/addon-b/devices"],
      ["GET", "/api/addons/addon-b/preview?type=movie&id=tt1"],
      ["POST", "/api/addons/addon-b/browse-preview", { type: "movie", catalog: "x" }],
      ["PATCH", "/api/accounts/acc-b", { name: "x" }],
      ["DELETE", "/api/accounts/acc-b"],
      ["POST", "/api/accounts/acc-b/test"],
      ["POST", "/api/accounts/acc-admin/test"],
      ["PUT", "/api/templates/t-b", { name: "x", description: "", filters: DEFAULT_FILTERS }],
      ["DELETE", "/api/templates/t-b"],
    ];
    for (const [method, path, body] of otherRows) {
      const init = body === undefined ? { method } : h.json(method, body);
      expect([method, path, (await h.as(ALICE, path, init)).status]).toEqual([method, path, 404]);
    }
    expect(h.repo.addons.get("addon-b")?.note).toBe("");
    expect(h.repo.templates.has("t-b")).toBe(true);
    // the admin may change Bob's rows
    const patched = await h.as(ADMIN, "/api/addons/addon-b", h.json("PATCH", { note: "hi" }));
    expect(patched.status).toBe(200);
    expect(h.repo.addons.get("addon-b")?.note).toBe("hi");
    const del = await h.as(ADMIN, "/api/templates/t-b", { method: "DELETE" });
    expect(del.status).toBe(200);
  });

  it("a user creates rows for themselves only", async () => {
    const h = await world();
    const tpl = await h.as(
      ALICE,
      "/api/templates",
      h.json("POST", { name: "Mine", description: "", filters: DEFAULT_FILTERS }),
    );
    expect(tpl.status).toBe(201);
    expect(((await tpl.json()) as Template).ownerUserId).toBe("u-a");
    const forBob = await h.as(
      ALICE,
      "/api/templates",
      h.json("POST", {
        name: "His",
        description: "",
        filters: DEFAULT_FILTERS,
        ownerUserId: "u-b",
      }),
    );
    expect(forBob.status).toBe(403);
    const asDefault = await h.as(
      ALICE,
      "/api/templates",
      h.json("POST", { name: "D", description: "", filters: DEFAULT_FILTERS, isDefault: true }),
    );
    expect(asDefault.status).toBe(403);
    const acc = await h.as(
      ALICE,
      "/api/accounts",
      h.json("POST", { name: "Mine", provider: "torbox", apiKey: "tb-alice-key-0002" }),
    );
    expect(acc.status).toBe(201);
    expect(((await acc.json()) as DebridAccount).ownerUserId).toBe("u-a");
  });

  it("an admin creates rows for another user", async () => {
    const h = await world();
    const res = await h.as(
      ADMIN,
      "/api/accounts",
      h.json("POST", {
        name: "Bob 2",
        provider: "torbox",
        apiKey: "tb-bob-key-00002",
        ownerUserId: "u-b",
      }),
    );
    expect(res.status).toBe(201);
    expect(((await res.json()) as DebridAccount).owner).toMatchObject({ id: "u-b" });
    const nobody = await h.as(
      ADMIN,
      "/api/templates",
      h.json("POST", { name: "X", description: "", filters: DEFAULT_FILTERS, ownerUserId: "u-zz" }),
    );
    expect(nobody.status).toBe(400);
  });
});
