import { describe, expect, it, vi } from "vite-plus/test";
import type {
  MediaMeta,
  MediaRequest,
  SourceCache,
  SourceContext,
  SourceSpec,
} from "../core/types.ts";
import { buildNyaaQueries, createNyaaSource, parseNyaaRss, parseNyaaSize } from "./nyaa.ts";
import { createSource } from "./registry.ts";

const H1 = "0123456789abcdef0123456789abcdef01234567";
const H2 = "89abcdef0123456789abcdef0123456789abcdef";

const item = (title: string, hash: string, extra = "") => `
  <item>
    <title>${title}</title>
    <link>https://nyaa.example/download/1.torrent</link>
    <guid isPermaLink="true">https://nyaa.example/view/1</guid>
    <nyaa:seeders>42</nyaa:seeders>
    <nyaa:leechers>3</nyaa:leechers>
    <nyaa:infoHash>${hash}</nyaa:infoHash>
    <nyaa:categoryId>1_2</nyaa:categoryId>
    <nyaa:size>1.5 GiB</nyaa:size>
    <nyaa:trusted>Yes</nyaa:trusted>${extra}
  </item>`;
const rss = (...items: string[]) =>
  `<?xml version="1.0" encoding="utf-8"?><rss xmlns:nyaa="https://nyaa.si/xmlns/nyaa" version="2.0"><channel><title>Nyaa</title>${items.join("")}</channel></rss>`;

const meta: MediaMeta = {
  type: "series",
  imdbId: "tt0388629",
  tmdbId: 37854,
  title: "One Piece",
  aliases: ["ワンピース", "One Piece: Wan Pīsu", "ONE PIECE"],
  year: 1999,
  absoluteEpisode: 1080,
};
const req: MediaRequest = {
  type: "series",
  rawId: "tt0388629:21:30",
  imdbId: "tt0388629",
  tmdbId: null,
  season: 21,
  episode: 30,
};

function memoryCache(): SourceCache & { store: Map<string, unknown> } {
  const store = new Map<string, unknown>();
  return {
    store,
    get: async <T>(k: string) => (store.get(k) as T | undefined) ?? null,
    put: async (k, v) => void store.set(k, v),
  };
}

describe("nyaa RSS", () => {
  it("parses titles (entities, CDATA), info hashes, sizes and seeders", () => {
    const out = parseNyaaRss(
      rss(
        item("[SubsPlease] One Piece - 1080 (1080p) [AB&amp;CD].mkv", H1.toUpperCase()),
        item("<![CDATA[[Erai-raws] One Piece - 1080 [720p]]]>", H2),
        item("no hash", "nope"),
      ),
    );
    expect(out).toEqual([
      {
        infoHash: H1,
        title: "[SubsPlease] One Piece - 1080 (1080p) [AB&CD].mkv",
        sizeBytes: Math.round(1.5 * 1024 ** 3),
        // "1.5 GiB" is rounded to 0.1 GiB
        sizeTolerance: Math.ceil(0.05 * 1024 ** 3),
        seeders: 42,
        origin: "Nyaa",
        magnet: null,
        downloadUrl: "https://nyaa.example/download/1.torrent",
      },
      expect.objectContaining({ infoHash: H2, title: "[Erai-raws] One Piece - 1080 [720p]" }),
    ]);
  });

  it.each([
    ["700 MiB", 700 * 1024 ** 2],
    ["12.5 KiB", 12_800],
    ["1 TiB", 1024 ** 4],
    ["3 Bytes", 3],
    ["", null],
    ["lots", null],
  ])("size %s", (s, bytes) => {
    expect(parseNyaaSize(s)).toBe(bytes);
  });

  it("searches the absolute episode, SxxEyy and batches for the first latin titles", () => {
    // Japanese script and "Wan Pīsu" (non-ASCII) are skipped, "ONE PIECE" is the same title
    expect(buildNyaaQueries(meta, req)).toEqual([
      "One Piece 1080",
      "One Piece S21E30",
      "One Piece batch",
    ]);
    expect(
      buildNyaaQueries({ ...meta, aliases: ["Kaizoku Ou"] }, req).filter((q) =>
        q.includes("Kaizoku"),
      ),
    ).toEqual(["Kaizoku Ou 1080", "Kaizoku Ou S21E30"]);
    // season 1 without a known absolute number: the episode is the absolute number
    const s1 = buildNyaaQueries(
      { ...meta, absoluteEpisode: undefined, aliases: [] },
      {
        ...req,
        season: 1,
        episode: 5,
      },
    );
    expect(s1).toEqual(["One Piece 05", "One Piece S01E05", "One Piece batch"]);
    const movie = buildNyaaQueries(
      { ...meta, type: "movie", aliases: [], title: "Suzume" },
      { ...req, type: "movie", season: null, episode: null },
    );
    expect(movie).toEqual(["Suzume"]);
  });
});

describe("nyaa source", () => {
  it("queries each category through ctx.fetch, caches answers and dedupes", async () => {
    const fetch = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      return new Response(
        rss(
          item(
            `${url.searchParams.get("q")} [1080p]`,
            url.searchParams.get("c") === "1_2" ? H1 : H2,
          ),
        ),
      );
    });
    const src = createNyaaSource(
      { url: "https://nyaa.example/", categories: ["1_2", "1_4"], filter: 2 },
      null,
      context(fetch),
      spec({}),
    );
    const signal = new AbortController().signal;
    const one = { ...meta, aliases: [] };
    const results = await src.search(one, req, signal);
    // 3 queries x 2 categories
    expect(fetch).toHaveBeenCalledTimes(6);
    // Requests run in parallel, so call order isn't fixed: pick the first query's 1_2 request.
    const urls = fetch.mock.calls.map((c) => new URL(String(c[0])));
    const first = urls.find(
      (u) => u.searchParams.get("c") === "1_2" && u.searchParams.get("q") === "One Piece 1080",
    );
    if (!first) throw new Error("no 1_2 request for the first query");
    expect(first.origin + first.pathname).toBe("https://nyaa.example/");
    expect(Object.fromEntries(first.searchParams)).toEqual({
      page: "rss",
      q: "One Piece 1080",
      c: "1_2",
      f: "2",
    });
    expect(new Set(results.map((r) => r.infoHash))).toEqual(new Set([H1, H2]));
    await src.search(one, req, signal);
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it("throws when every request fails, without the URL in the message", async () => {
    const fetch = vi.fn(async () => new Response("down", { status: 503 }));
    const src = createNyaaSource({ url: "https://nyaa.example" }, null, context(fetch), spec({}));
    const err = await src.search(meta, req, new AbortController().signal).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).message)).not.toContain("q=");
    expect(String((err as Error).message)).not.toContain("One");
  });

  it("is registered as the nyaa kind and validates its settings", () => {
    const ctx = context(vi.fn(async () => new Response("")));
    expect(createSource(spec({ categories: ["1_0"] }), ctx).id).toBe("s1");
    expect(() => createSource(spec({ categories: ["anime"] }), ctx)).toThrow(/invalid nyaa/);
  });
});

function context(fetch: (input: string | URL) => Promise<Response>): SourceContext {
  return {
    fetch: fetch as typeof globalThis.fetch,
    cache: memoryCache(),
    debrid: null,
    learned: null,
    now: () => 0,
  };
}

function spec(config: Record<string, unknown>): SourceSpec {
  return { id: "s1", kind: "nyaa", name: "Nyaa mirror", config, secret: null };
}
