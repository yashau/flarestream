import { ADMIN_ONLY_CODE, NO_ACCESS_CODE, NO_ACCESS_ERROR, type Me } from "@shared/api.ts";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vite-plus/test";
import { ApiRequestError } from "./api-client.ts";
import { cachedIsAdmin, isAdmin, meLabel, meQuery, noAccess } from "./me.ts";
import { isAdminOnlyPath, navItems } from "./nav.ts";

const me = (over: Partial<Me> = {}): Me => ({
  id: "u1",
  email: "alice@example.com",
  nickname: "",
  role: "user",
  via: "user",
  ...over,
});

describe("noAccess", () => {
  it("recognises the 403 for an email without an invite, with that email", () => {
    const err = new ApiRequestError(403, {
      error: NO_ACCESS_ERROR,
      code: NO_ACCESS_CODE,
      email: "bob@example.com",
    });
    expect(noAccess(err)).toEqual({ email: "bob@example.com" });
    expect(
      noAccess(new ApiRequestError(403, { error: "no access", code: NO_ACCESS_CODE })),
    ).toEqual({ email: null });
  });

  it("ignores every other error (admins only, server errors, network)", () => {
    expect(
      noAccess(new ApiRequestError(403, { error: "admins only", code: ADMIN_ONLY_CODE })),
    ).toBe(null);
    expect(noAccess(new ApiRequestError(500, { error: "boom" }))).toBeNull();
    expect(noAccess(new Error("offline"))).toBeNull();
  });
});

describe("roles", () => {
  it("is an admin only with the admin role", () => {
    expect(isAdmin(me({ role: "admin" }))).toBe(true);
    expect(isAdmin(me())).toBe(false);
    expect(isAdmin(undefined)).toBe(false);
  });

  it("reads the cached person for route loaders", () => {
    const qc = new QueryClient();
    expect(cachedIsAdmin(qc)).toBe(false);
    qc.setQueryData(meQuery.queryKey, me({ role: "admin" }));
    expect(cachedIsAdmin(qc)).toBe(true);
    qc.setQueryData(meQuery.queryKey, me());
    expect(cachedIsAdmin(qc)).toBe(false);
  });

  it("labels you by nickname, else email", () => {
    expect(meLabel(me({ nickname: " Ali " }))).toBe("Ali");
    expect(meLabel(me())).toBe("alice@example.com");
    expect(meLabel(me({ email: null }))).toBe("You");
  });
});

describe("navigation", () => {
  it("hides admin pages from users", () => {
    expect(navItems("user").map((i) => i.label)).toEqual([
      "Addons",
      "Templates",
      "Debrid accounts",
    ]);
  });

  it("shows admins everything, Users included", () => {
    expect(navItems("admin").map((i) => i.to)).toEqual([
      "/addons",
      "/templates",
      "/accounts",
      "/users",
      "/sources",
      "/instance",
    ]);
  });

  it("knows which paths are admin-only", () => {
    expect(isAdminOnlyPath("/users")).toBe(true);
    expect(isAdminOnlyPath("/instance")).toBe(true);
    expect(isAdminOnlyPath("/sources/x")).toBe(true);
    expect(isAdminOnlyPath("/addons")).toBe(false);
    expect(isAdminOnlyPath("/usersx")).toBe(false);
  });
});
