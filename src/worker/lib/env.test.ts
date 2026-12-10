import { describe, expect, it } from "vite-plus/test";
import { browseKeys, metaConfig, redact, type AppEnv } from "./env.ts";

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

describe("browse secrets", () => {
  it("reads the optional browse keys, treating empty strings as unset", () => {
    expect(
      browseKeys({
        ...base,
        TMDB_API_KEY: "t",
        MAL_CLIENT_ID: " mal ",
        FANART_API_KEY: "",
        MDBLIST_API_KEY: "mdb",
      }),
    ).toEqual({ tmdb: "t", mal: "mal", mdblist: "mdb" });
    expect(browseKeys(base)).toEqual({});
  });

  it("redacts the new secrets from messages", () => {
    const env = {
      ...base,
      MAL_CLIENT_ID: "mal-client-0001",
      FANART_API_KEY: "fanart-key-0002",
      MDBLIST_API_KEY: "mdblist-key-0003",
    };
    const out = redact("a mal-client-0001 b fanart-key-0002 c mdblist-key-0003", env);
    expect(out).toBe("a *** b *** c ***");
  });
});
