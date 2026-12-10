import { describe, expect, it } from "vite-plus/test";
import { ATTRIBUTION_CATEGORY, TMDB_ATTRIBUTION } from "@shared/attribution.ts";
import { ATTRIBUTION_LINKS, FANART_LINK, withAttribution } from "./attribution.ts";

describe("withAttribution", () => {
  it("links TheTVDB.com directly and carries TMDB's notice", () => {
    expect(ATTRIBUTION_LINKS).toEqual([
      { name: "Metadata provided by TheTVDB", category: "Attribution", url: "https://thetvdb.com" },
      {
        name: "This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.",
        category: "Attribution",
        url: "https://www.themoviedb.org",
      },
    ]);
    expect(TMDB_ATTRIBUTION.text).toBe(ATTRIBUTION_LINKS[1]?.name);
  });

  it("appends after the meta's own links, once, without mutating it", () => {
    const imdb = { name: "IMDb", category: "imdb", url: "https://imdb.com/title/tt0133093" };
    const meta = { id: "tt0133093", links: [imdb] };
    const once = withAttribution(meta);
    expect(once.links).toEqual([imdb, ...ATTRIBUTION_LINKS]);
    expect(meta.links).toEqual([imdb]);
    expect(withAttribution(once).links).toEqual(once.links);
    // a provider's own attribution (fanart.tv, from the art enricher) stays
    expect(withAttribution({ links: [FANART_LINK] }).links).toEqual([
      FANART_LINK,
      ...ATTRIBUTION_LINKS,
    ]);
    expect(withAttribution({ id: "fslib:x" }).links.map((l) => l.category)).toEqual([
      ATTRIBUTION_CATEGORY,
      ATTRIBUTION_CATEGORY,
    ]);
  });
});
