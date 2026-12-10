import { describe, expect, it, vi } from "vite-plus/test";
import { memoryKv } from "../sources/fetch-mock.ts";
import { createKvCache, KV_MIN_TTL_SECONDS, sha256Hex } from "./kv-cache.ts";

describe("createKvCache", () => {
  it("is a no-op without a namespace", async () => {
    const c = createKvCache(undefined);
    await c.put("a", { x: 1 }, 100);
    expect(await c.get("a")).toBeNull();
    await c.delete("a");
  });

  it("round-trips JSON with a prefix and clamps TTL to the KV minimum", async () => {
    const kv = memoryKv();
    const put = vi.spyOn(kv, "put");
    const c = createKvCache(kv, "p:");
    await c.put("a", { x: 1 }, 5);
    expect(put).toHaveBeenCalledWith("p:a", '{"x":1}', { expirationTtl: KV_MIN_TTL_SECONDS });
    expect(await c.get<{ x: number }>("a")).toEqual({ x: 1 });
    await c.delete("a");
    expect(await c.get("a")).toBeNull();
  });

  it("swallows KV failures", async () => {
    const kv = memoryKv();
    vi.spyOn(kv, "get").mockRejectedValue(new Error("kv down"));
    vi.spyOn(kv, "put").mockRejectedValue(new Error("kv down"));
    const c = createKvCache(kv);
    await expect(c.get("a")).resolves.toBeNull();
    await expect(c.put("a", 1, 60)).resolves.toBeUndefined();
  });
});

describe("sha256Hex", () => {
  it("matches the known digest of 'abc'", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
