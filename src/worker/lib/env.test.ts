import { describe, expect, it } from "vite-plus/test";
import { metaConfig, type AppEnv } from "./env.ts";

const base = { DB: {} as D1Database, CACHE: {} as KVNamespace } satisfies AppEnv;

describe("metaConfig", () => {
  it("passes the TVDB key and PIN when set", () => {
    const cfg = metaConfig({ ...base, TMDB_API_KEY: " t ", TVDB_API_KEY: "k", TVDB_PIN: "1234" });
    expect(cfg).toEqual({ tmdbKey: "t", tvdbKey: "k", tvdbPin: "1234", cache: base.CACHE });
  });

  it("treats empty strings as unset", () => {
    expect(metaConfig({ ...base, TVDB_API_KEY: "k", TVDB_PIN: "" })).toEqual({
      tmdbKey: "",
      tvdbKey: "k",
      cache: base.CACHE,
    });
    expect(metaConfig({ ...base, TVDB_API_KEY: " ", TVDB_PIN: "1234" })).toEqual({
      tmdbKey: "",
      cache: base.CACHE,
    });
  });
});
