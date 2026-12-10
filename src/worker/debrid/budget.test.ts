import { beforeEach, describe, expect, it } from "vite-plus/test";
import { memoryKv } from "../sources/fetch-mock.ts";
import { clearBudgetMemory, UncachedAddBudget } from "./budget.ts";

beforeEach(() => {
  clearBudgetMemory();
});

describe("UncachedAddBudget", () => {
  it("allows `limit` adds per rolling hour, shared through KV", async () => {
    const kv = memoryKv();
    let now = Date.parse("2026-12-10T10:00:00Z");
    const make = () =>
      new UncachedAddBudget({ ns: kv, account: Promise.resolve("acct"), limit: 3, now: () => now });
    const a = make();
    expect(await a.take()).toBe(true);
    now += 10 * 60_000;
    expect(await a.take()).toBe(true);
    clearBudgetMemory(); // another isolate: only KV is shared
    const b = make();
    expect(await b.remaining()).toBe(1);
    expect(await b.take()).toBe(true);
    expect(await b.take()).toBe(false);
    // the first add leaves the window an hour after it was made
    now = Date.parse("2026-12-10T11:00:00.001Z");
    expect(await b.remaining()).toBe(1);
    expect(await b.take()).toBe(true);
    expect(await b.take()).toBe(false);
  });

  it("keeps budgets per account and works without KV", async () => {
    const one = new UncachedAddBudget({ ns: undefined, account: Promise.resolve("one"), limit: 1 });
    const two = new UncachedAddBudget({ ns: undefined, account: Promise.resolve("two"), limit: 1 });
    expect(await one.take()).toBe(true);
    expect(await one.take()).toBe(false);
    expect(await two.take()).toBe(true);
  });
});
