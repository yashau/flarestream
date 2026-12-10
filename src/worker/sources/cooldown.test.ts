import { describe, expect, it } from "vite-plus/test";
import type { SourceContext } from "../core/types.ts";
import { HttpError } from "../lib/http.ts";
import { COOLDOWN_MAX_S, COOLDOWN_MIN_S, sourceCooldown } from "./cooldown.ts";

function harness() {
  let now = Date.parse("2026-12-10T12:00:00Z");
  const store = new Map<string, { value: unknown; ttl: number }>();
  const ctx = {
    cache: {
      get: async <T>(k: string) => (store.get(k)?.value as T | undefined) ?? null,
      put: async (k: string, value: unknown, ttl: number) => {
        store.set(k, { value, ttl });
      },
    },
    now: () => now,
  } as unknown as SourceContext;
  return { ctx, store, advance: (ms: number) => (now += ms) };
}

const refusal = (status: number, retryAfterMs: number | null = null) =>
  new HttpError(`X GET site.example: HTTP ${status}`, { kind: "status", status, retryAfterMs });
const errorOf = (p: Promise<unknown>) =>
  p.then(
    () => "no error",
    (e: unknown) => (e instanceof Error ? e.message : "not an Error"),
  );

describe("sourceCooldown", () => {
  it("passes answers and other errors through untouched", async () => {
    const { ctx, store } = harness();
    const cd = sourceCooldown(ctx, "Site", "site.example");
    expect(await cd.run(async () => 42)).toBe(42);
    const other = refusal(502);
    await expect(cd.run(() => Promise.reject(other))).rejects.toBe(other);
    expect(store.size).toBe(0);
  });

  it("a 429 pauses the source for Retry-After, within bounds, without further requests", async () => {
    const { ctx, store, advance } = harness();
    const cd = sourceCooldown(ctx, "Site", "site.example");
    expect(await errorOf(cd.run(() => Promise.reject(refusal(429, 120_000))))).toBe(
      "Site: site.example refused the request (HTTP 429); paused for 120 s",
    );
    expect([...store.values()][0]?.ttl).toBe(120);
    let asked = 0;
    const request = async () => ++asked;
    advance(30_000);
    expect(await errorOf(cd.run(request))).toBe(
      "Site: site.example refused the request (HTTP 429); paused for 90 s",
    );
    expect(asked).toBe(0);
    // the marker outlives its time in a cache that keeps it longer: ask again
    advance(90_000);
    expect(await cd.run(request)).toBe(1);
  });

  it("a 403 pauses too; the pause is clamped", async () => {
    const { ctx, store } = harness();
    const cd = sourceCooldown(ctx, "Site", "site.example");
    expect(await errorOf(cd.run(() => Promise.reject(refusal(403))))).toContain(
      `(HTTP 403); paused for ${COOLDOWN_MIN_S} s`,
    );
    store.clear();
    await errorOf(cd.run(() => Promise.reject(refusal(429, 86_400_000))));
    expect([...store.values()][0]?.ttl).toBe(COOLDOWN_MAX_S);
  });

  it("is shared per host, not per source object", async () => {
    const { ctx } = harness();
    await errorOf(sourceCooldown(ctx, "A", "site.example").run(() => Promise.reject(refusal(429))));
    expect(await errorOf(sourceCooldown(ctx, "B", "site.example").run(async () => 1))).toContain(
      "B: site.example refused",
    );
    expect(await sourceCooldown(ctx, "C", "other.example").run(async () => 1)).toBe(1);
  });
});
