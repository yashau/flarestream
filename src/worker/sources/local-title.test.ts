import { describe, expect, it } from "vite-plus/test";
import { localTitlesFor, retitle } from "./local-title.ts";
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

describe("retitle", () => {
  it("replaces a leading local title, keeping the rest", () => {
    expect(retitle("Contra.o.Tempo.2006.1080p.BluRay", ["Contra o Tempo"], "Déjà Vu")).toBe(
      "Déjà Vu 2006.1080p.BluRay",
    );
    expect(retitle("Um Sonho de Liberdade: 1994 720p", ["um sonho de liberdade"], "X")).toBe(
      "X 1994 720p",
    );
    expect(retitle("[ACESSE comando1.com] Wisting 2019 [720p]", ["Wisting"], "W")).toBe(
      "W 2019 [720p]",
    );
    expect(
      retitle("comando1.com - O.Grande.Mestre.4.2020.720p", ["O Grande Mestre 4"], "IM4"),
    ).toBe("IM4 2020.720p");
    expect(retitle("Брат", ["Брат"], "Brother")).toBe("Brother");
  });

  it("null when no local title starts the name", () => {
    expect(retitle("Outro Filme 2006 1080p", ["Contra o Tempo"], "Déjà Vu")).toBeNull();
    expect(retitle("Contra 2006", ["Contra o Tempo"], "Déjà Vu")).toBeNull();
    expect(retitle("Anything", [], "T")).toBeNull();
  });
});
