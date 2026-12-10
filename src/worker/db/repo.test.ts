import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { parseFilters } from "./repo.ts";

describe("parseFilters", () => {
  it("reads a profile saved with the retired AniList anime search as MyAnimeList", () => {
    const stored = JSON.stringify({ browse: { region: "DE", animeSearch: "anilist" } });
    expect(parseFilters(stored).browse).toEqual({ region: "DE", animeSearch: "mal" });
  });

  it("keeps today's values and falls back to the defaults when unreadable", () => {
    const stored = JSON.stringify({ browse: { animeSearch: "kitsu" } });
    expect(parseFilters(stored).browse).toEqual({ animeSearch: "kitsu" });
    expect(parseFilters(JSON.stringify({ browse: { animeSearch: "nope" } }))).toEqual(
      DEFAULT_FILTERS,
    );
    expect(parseFilters("not json")).toEqual(DEFAULT_FILTERS);
  });
});
