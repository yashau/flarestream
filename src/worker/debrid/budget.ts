/**
 * Rolling-hour counter of uncached adds per debrid account, kept in KV so every viewer of
 * a shared account sees the same budget. KV is eventually consistent and has no atomic
 * increment, so this is a best-effort guard that refuses *before* the provider does; the
 * provider's own 429 remains the hard limit. Without KV it degrades to a per-isolate count.
 */
import { createKvCache, type KvCache } from "../lib/kv-cache.ts";

/** KV key prefix of the counters: state that survives a deploy (lib/deploy-cache.ts) */
export const BUDGET_KV_PREFIX = "budget:v1:";
const WINDOW_MS = 3600_000;
const memory = new Map<string, number[]>();

export class UncachedAddBudget {
  private readonly kv: KvCache;
  private readonly key: Promise<string>;
  private readonly limit: number;
  private readonly now: () => number;

  constructor(opts: {
    ns: KVNamespace | undefined;
    /** stable, non-secret account id (e.g. a hash of the api key) */
    account: Promise<string>;
    limit: number;
    now?: () => number;
  }) {
    this.kv = createKvCache(opts.ns, BUDGET_KV_PREFIX);
    this.key = opts.account.then((a) => `uncached:${a}`);
    this.limit = opts.limit;
    this.now = opts.now ?? Date.now;
  }

  private async recent(key: string): Promise<number[]> {
    const stored = (await this.kv.get<number[]>(key)) ?? memory.get(key) ?? [];
    const cutoff = this.now() - WINDOW_MS;
    return stored.filter((t) => typeof t === "number" && t > cutoff);
  }

  /** Adds left in the current rolling hour. */
  async remaining(): Promise<number> {
    return Math.max(0, this.limit - (await this.recent(await this.key)).length);
  }

  /** Records one add if the budget allows it; returns false when the budget is used up. */
  async take(): Promise<boolean> {
    const key = await this.key;
    const recent = await this.recent(key);
    if (recent.length >= this.limit) return false;
    recent.push(this.now());
    memory.set(key, recent);
    await this.kv.put(key, recent, WINDOW_MS / 1000 + 60);
    return true;
  }
}

/** Test helper: forget per-isolate counts. */
export function clearBudgetMemory(): void {
  memory.clear();
}
