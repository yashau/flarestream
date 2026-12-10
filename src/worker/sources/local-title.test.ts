import { describe, expect, it } from "vite-plus/test";
import { localTitlesFor } from "./local-title.ts";
import { movieMeta } from "./source-testing.ts";

describe("localTitlesFor", () => {
  it("listed tags first, then other countries of the language, deduplicated", () => {
    const meta = {
      ...movieMeta,
      localTitles: {
        "pt-PT": "Matrix (PT)",
        "ru-RU": "Матрица",
        "pt-BR": "Matrix",
        "PT-AO": "matrix",
      },
    };
    expect(localTitlesFor(meta, ["pt-BR"])).toEqual(["Matrix", "Matrix (PT)"]);
    expect(localTitlesFor(meta, ["ru-RU"])).toEqual(["Матрица"]);
    expect(localTitlesFor(meta, ["de-DE"])).toEqual([]);
    expect(localTitlesFor(movieMeta, ["ru-RU"])).toEqual([]);
  });
});
