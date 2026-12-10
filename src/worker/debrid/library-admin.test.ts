import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { json, mockFetch, notFound, type RecordedRequest } from "../sources/fetch-mock.ts";
import { createLibraryAdmin, RD_PAGE } from "./library-admin.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const KEY = "secret-key-0001";
const route =
  (handlers: Record<string, (r: RecordedRequest) => Response>) => (r: RecordedRequest) => {
    const h = handlers[`${r.method} ${r.url.pathname}`];
    return h ? h(r) : notFound(r);
  };
const ok = (data: unknown) => json({ success: true, error: null, detail: "ok", data });

describe("TorBox library admin", () => {
  it("lists torrents (lowercase hash, finished = downloaded and present)", async () => {
    const calls = mockFetch(
      route({
        "GET /v1/api/torrents/mylist": () =>
          ok([
            {
              id: 7,
              hash: "A".repeat(40),
              name: "x",
              download_finished: true,
              download_present: true,
            },
            { id: 8, hash: "b".repeat(40), name: "y", download_finished: false },
            { hash: "c".repeat(40) },
          ]),
      }),
    );
    expect(await createLibraryAdmin("torbox", KEY).list()).toEqual([
      { id: "7", hash: "a".repeat(40), name: "x", finished: true },
      { id: "8", hash: "b".repeat(40), name: "y", finished: false },
    ]);
    expect(calls[0]?.url.searchParams.get("bypass_cache")).toBe("true");
  });

  it("an empty account (ITEM_NOT_FOUND) lists nothing", async () => {
    mockFetch(
      route({
        "GET /v1/api/torrents/mylist": () =>
          json({ success: true, error: "ITEM_NOT_FOUND", detail: "none", data: null }, 404),
      }),
    );
    expect(await createLibraryAdmin("torbox", KEY).list()).toEqual([]);
  });

  it("removes by id with controltorrent delete", async () => {
    const calls = mockFetch(route({ "POST /v1/api/torrents/controltorrent": () => ok(null) }));
    await createLibraryAdmin("torbox", KEY).remove("7");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ torrent_id: 7, operation: "delete" });
    expect(calls[0]?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
  });
});

describe("Real-Debrid library admin", () => {
  it("reads pages until a short one", async () => {
    const page = (n: number, from: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `T${from + i}`,
        hash: "D".repeat(40),
        filename: "f",
        status: i === 0 ? "downloaded" : "downloading",
      }));
    const calls = mockFetch(
      route({
        "GET /rest/1.0/torrents": (r) =>
          json(r.url.searchParams.get("page") === "1" ? page(RD_PAGE, 0) : page(2, RD_PAGE)),
      }),
    );
    const list = await createLibraryAdmin("realdebrid", KEY).list();
    expect(list).toHaveLength(RD_PAGE + 2);
    expect(list[0]).toEqual({ id: "T0", hash: "d".repeat(40), name: "f", finished: true });
    expect(calls.map((c) => c.url.searchParams.get("page"))).toEqual(["1", "2"]);
  });

  it("removes with DELETE /torrents/delete/{id}", async () => {
    const calls = mockFetch(
      route({ "DELETE /rest/1.0/torrents/delete/T9": () => new Response(null, { status: 204 }) }),
    );
    await createLibraryAdmin("realdebrid", KEY).remove("T9");
    expect(calls).toHaveLength(1);
  });
});
