import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { DebridFile, PlayTarget } from "../core/types.ts";
import {
  json,
  memoryKv,
  mockFetch,
  notFound,
  type RecordedRequest,
} from "../sources/fetch-mock.ts";
import { clearBudgetMemory } from "./budget.ts";
import { createTorboxProvider, TORBOX_PRIVATE_SEED_PREFERENCE } from "./torbox.ts";

beforeEach(() => {
  clearBudgetMemory();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const KEY = "torbox-secret-key-0002";
const H = "f".repeat(40);
const TORRENT = new TextEncoder().encode("d4:infod4:name1:p7:privatei1eee");
const selectFile = (files: DebridFile[]): DebridFile | null => files[0] ?? null;
const ok = <T>(data: T) => json({ success: true, error: null, detail: "ok", data });

const target = (over: Partial<PlayTarget> = {}): PlayTarget => ({
  infoHash: H,
  type: "movie",
  season: null,
  episode: null,
  private: true,
  ...over,
});

function fields(req: RecordedRequest | undefined): Map<string, string | File> {
  const out = new Map<string, string | File>();
  (req?.raw as FormData | undefined)?.forEach((v, k) => out.set(k, v));
  return out;
}

const routes = (create: (req: RecordedRequest) => Response) => (req: RecordedRequest) => {
  const key = `${req.method} ${req.url.pathname}`;
  if (key === "GET /v1/api/torrents/mylist")
    return req.url.searchParams.get("id") === "7"
      ? ok({ id: 7, hash: H, download_state: "downloading", progress: 0.5 })
      : ok([]);
  if (key === "GET /v1/api/queued/getqueued") return ok([]);
  if (key === "GET /v1/api/user/me") return ok({ plan: 2 });
  if (key === "POST /v1/api/torrents/createtorrent") return create(req);
  return notFound(req);
};

describe("TorBox private torrents", () => {
  it("uploads the .torrent on the cached-only try and on the uncached add", async () => {
    const calls = mockFetch(
      routes((req) =>
        fields(req).get("add_only_if_cached") === "true"
          ? json({ success: false, error: "DOWNLOAD_NOT_CACHED", detail: "no", data: null }, 404)
          : ok({ torrent_id: 7, hash: H }),
      ),
    );
    const res = await createTorboxProvider(KEY, { selectFile, cache: memoryKv() }).resolve(
      target({ torrentFile: TORRENT, allowUncached: true }),
    );
    expect(res).toEqual({ status: "downloading", progress: 50, queued: true });
    const creates = calls.filter((c) => c.url.pathname.endsWith("/createtorrent"));
    expect(creates).toHaveLength(2);
    for (const c of creates) {
      const f = fields(c);
      expect(f.has("magnet")).toBe(false);
      expect(f.get("seed")).toBe(TORBOX_PRIVATE_SEED_PREFERENCE);
      const file = f.get("file");
      expect(file).toBeInstanceOf(Blob);
      expect(new Uint8Array(await (file as Blob).arrayBuffer())).toEqual(TORRENT);
    }
    // nothing is ever deleted on TorBox
    expect(calls.some((c) => c.method === "DELETE" || c.url.pathname.includes("control"))).toBe(
      false,
    );
  });

  it("adds the tracker magnet when there is no file", async () => {
    const magnet = `magnet:?xt=urn:btih:${H}&tr=https%3A%2F%2Ft.example%2Fannounce`;
    const calls = mockFetch(routes(() => ok({ torrent_id: 7, hash: H })));
    await createTorboxProvider(KEY, { selectFile }).resolve(target({ magnet }));
    const create = calls.find((c) => c.url.pathname.endsWith("/createtorrent"));
    expect(fields(create).get("magnet")).toBe(magnet);
    expect(fields(create).has("file")).toBe(false);
  });
});
