import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { accountsQuery, addonsQuery, templatesQuery } from "./api.ts";
import {
  ownedAccountsQuery,
  ownedAddonsQuery,
  ownedTemplatesQuery,
  usableAccountsQuery,
} from "./users-api.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch() {
  const fetch = vi.fn(async () => new Response("[]", { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const urlOf = (fetch: ReturnType<typeof stubFetch>) => String(fetch.mock.calls[0]?.at(0));

describe("person filters (?owner=)", () => {
  it("asks the server for one person's rows", async () => {
    const qc = new QueryClient();
    let fetch = stubFetch();
    await qc.fetchQuery(ownedAddonsQuery("u 1"));
    expect(urlOf(fetch)).toBe("/api/addons?owner=u%201");
    fetch = stubFetch();
    await qc.fetchQuery(ownedAccountsQuery("u1"));
    expect(urlOf(fetch)).toBe("/api/accounts?owner=u1");
    fetch = stubFetch();
    await qc.fetchQuery(ownedTemplatesQuery("u1"));
    expect(urlOf(fetch)).toBe("/api/templates?owner=u1");
  });

  it("is the plain list (same cache) for everyone", () => {
    expect(ownedAddonsQuery("").queryKey).toEqual(addonsQuery.queryKey);
    expect(ownedAccountsQuery("").queryKey).toEqual(accountsQuery.queryKey);
    expect(ownedTemplatesQuery("").queryKey).toEqual(templatesQuery.queryKey);
  });

  it("keeps per-person lists under keys the existing invalidations reach", () => {
    expect(ownedAccountsQuery("u1").queryKey.slice(0, 1)).toEqual(["accounts"]);
    expect(ownedTemplatesQuery("u1").queryKey.slice(0, 1)).toEqual(["templates"]);
    // ["addons"] is only ever invalidated exactly, so person lists have their own root
    expect(ownedAddonsQuery("u1").queryKey).toEqual(["addons-owner", "u1"]);
  });

  it("asks for another person's usable accounts only when named", async () => {
    const qc = new QueryClient();
    let fetch = stubFetch();
    await qc.fetchQuery(usableAccountsQuery());
    expect(urlOf(fetch)).toBe("/api/accounts/usable");
    fetch = stubFetch();
    await qc.fetchQuery(usableAccountsQuery("u2"));
    expect(urlOf(fetch)).toBe("/api/accounts/usable?userId=u2");
  });
});
