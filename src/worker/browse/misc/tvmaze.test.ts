import { describe, expect, it } from "vite-plus/test";
import { testCtx, NOW } from "../lists/test-ctx.ts";
import { localDate, plainText, schedule, scheduleCountry, scheduleToPreviews } from "./tvmaze.ts";

const show = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Show ${id}`,
  type: "Scripted",
  genres: ["Drama"],
  premiered: "2020-01-05",
  summary: "<p><b>Show</b> &amp; tell</p>",
  image: { medium: `https://static.tvmaze.com/m/${id}.jpg` },
  externals: { imdb: `tt${id}`, thetvdb: 7000 + id },
  ...extra,
});

describe("TVmaze schedule", () => {
  it("dedupes shows, sorts by air time, skips news/talk shows, maps tt then tvdb ids", () => {
    const out = scheduleToPreviews([
      { airstamp: "2026-12-11T02:00:00+00:00", show: show(1) },
      {
        airstamp: "2026-12-11T01:00:00+00:00",
        show: show(2, { externals: { imdb: null, thetvdb: 55 } }),
      },
      { airstamp: "2026-12-11T01:30:00+00:00", show: show(1) },
      { airstamp: "2026-12-11T00:00:00+00:00", show: show(3, { type: "News" }) },
      { airstamp: "2026-12-11T00:30:00+00:00", show: show(4, { type: "Talk Show" }) },
      { airstamp: "2026-12-11T03:00:00+00:00", show: show(5, { externals: null }) },
    ]);
    expect(out.map((m) => m.id)).toEqual(["tvdb:55", "tt1"]);
    expect(out[1]).toEqual({
      id: "tt1",
      type: "series",
      name: "Show 1",
      poster: "https://static.tvmaze.com/m/1.jpg",
      description: "Show & tell",
      releaseInfo: "2020",
      genres: ["Drama"],
    });
  });

  it("uses the genre option as the country, else the settings region", () => {
    expect(scheduleCountry("GB", "US")).toBe("GB");
    expect(scheduleCountry(null, "NZ")).toBe("NZ");
    expect(scheduleCountry("XX", "US")).toBe("US");
  });

  it("takes the date in the country's own time zone", () => {
    const lateUtc = Date.parse("2026-12-10T23:30:00Z");
    expect(localDate("US", lateUtc)).toBe("2026-12-10");
    expect(localDate("JP", lateUtc)).toBe("2026-12-11");
    expect(localDate("NZ", lateUtc)).toBe("2026-12-10");
  });

  it("strips HTML", () => {
    expect(plainText("<p>A&#39;s <i>b</i></p>\n")).toBe("A's b");
  });

  it("merges broadcast and streaming schedules, asks once per country and day, caches an hour", async () => {
    const t = testCtx((u) =>
      u.pathname === "/schedule"
        ? [{ airstamp: "2026-12-10T23:00:00+00:00", show: show(9) }]
        : u.pathname === "/schedule/web"
          ? [
              { airstamp: "2026-12-10T08:00:00+00:00", _embedded: { show: show(8) } },
              { airstamp: "2026-12-10T09:00:00+00:00", _embedded: { show: show(9) } },
            ]
          : undefined,
    );
    const metas = await schedule("US", t.ctx);
    expect(metas.map((m) => m.id)).toEqual(["tt8", "tt9"]);
    const date = localDate("US", NOW);
    expect(t.urls.map((u) => u.href).sort()).toEqual([
      `https://api.tvmaze.com/schedule/web?country=US&date=${date}`,
      `https://api.tvmaze.com/schedule?country=US&date=${date}`,
    ]);
    await schedule("US", t.ctx);
    expect(t.urls).toHaveLength(2);
  });

  it("serves half a schedule when one call fails, without caching it", async () => {
    const t = testCtx((u) =>
      u.pathname === "/schedule"
        ? [{ airstamp: "2026-12-10T23:00:00+00:00", show: show(9) }]
        : new Response("down", { status: 500 }),
    );
    expect((await schedule("GB", t.ctx)).map((m) => m.id)).toEqual(["tt9"]);
    const before = t.urls.length;
    await schedule("GB", t.ctx);
    expect(t.urls.length).toBeGreaterThan(before);
  });
});
