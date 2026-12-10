import { describe, expect, it } from "vite-plus/test";
import { createConnectionPool, pooledCache } from "./pool.ts";
import { memoryKv } from "./fetch-mock.ts";

const tick = (ms = 2) => new Promise((r) => setTimeout(r, ms));

describe("connection pool", () => {
  it("never runs more than `limit` at once and serves waiters in order", async () => {
    const pool = createConnectionPool(2);
    let active = 0;
    let peak = 0;
    const order: number[] = [];
    await Promise.all(
      [0, 1, 2, 3, 4].map((i) =>
        pool.run(async () => {
          active++;
          peak = Math.max(peak, active);
          await tick();
          order.push(i);
          active--;
        }),
      ),
    );
    expect(peak).toBe(2);
    expect(order).toEqual([0, 1, 2, 3, 4]);
    expect(pool.active()).toBe(0);
  });

  it("releases the slot when the work throws", async () => {
    const pool = createConnectionPool(1);
    await expect(pool.run(async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(await pool.run(async () => 7)).toBe(7);
  });

  it("holds a fetch slot until the body is read, then hands back a readable response", async () => {
    let bodyRead = false;
    const base: typeof fetch = async () =>
      new Response(
        new ReadableStream({
          async pull(ctrl) {
            await tick(5);
            ctrl.enqueue(new TextEncoder().encode("hello"));
            bodyRead = true;
            ctrl.close();
          },
        }),
        { status: 201, headers: { "x-a": "1" } },
      );
    const pool = createConnectionPool(1, base);
    const res = await pool.fetch("https://x.example/");
    expect(bodyRead).toBe(true);
    expect(pool.active()).toBe(0);
    expect(res.status).toBe(201);
    expect(res.headers.get("x-a")).toBe("1");
    expect(await res.text()).toBe("hello");
  });

  it("pooled cache goes through the pool and is a no-op without KV", async () => {
    const pool = createConnectionPool(1);
    const kv = memoryKv();
    const cache = pooledCache(kv, pool);
    await cache.put("k", { a: 1 }, 30);
    expect(await cache.get("k")).toEqual({ a: 1 });
    expect([...kv.store.keys()]).toEqual(["src:k"]);
    const none = pooledCache(undefined, pool);
    await none.put("k", 1, 60);
    expect(await none.get("k")).toBeNull();
  });

  it("uses a cached search answer only while younger than the search's freshness bound", async () => {
    const pool = createConnectionPool(1);
    const kv = memoryKv();
    let now = 1_000_000;
    const write = pooledCache(kv, pool, undefined, { now: () => now });
    await write.put("answer", ["release"], 3600);
    await write.put("caps", { search: true }, 3600);
    const hot = pooledCache(kv, pool, undefined, { now: () => now, resultsMaxAgeS: 30 });
    now += 29_000;
    expect(await hot.get("answer", { results: true })).toEqual(["release"]);
    now += 1_000;
    // 30 s old: a hot title's search asks the source again
    expect(await hot.get("answer", { results: true })).toBeNull();
    // other entries (capabilities, cooldowns, hints) live for their TTL
    expect(await hot.get("caps")).toEqual({ search: true });
    // without a bound only the TTL counts
    expect(await write.get("answer", { results: true })).toEqual(["release"]);
  });

  it("reads a value stored before entries carried their time as a miss", async () => {
    const pool = createConnectionPool(1);
    const kv = memoryKv();
    await kv.put("src:old", JSON.stringify([{ title: "x" }]));
    expect(await pooledCache(kv, pool).get("old")).toBeNull();
  });
});
