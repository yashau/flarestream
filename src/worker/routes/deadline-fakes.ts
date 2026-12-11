/**
 * Slow fakes for the deadline tests (stream-deadline.test.ts, search-latency.test.ts): a
 * harness on fake timers whose meta, sources and cache check take set times, and a request
 * helper that moves the clock until the answer is out. Only imported by *.test.ts files.
 */
import { vi } from "vite-plus/test";
import { LIBRARY_SOURCE_ID } from "@shared/sources.ts";
import type { Availability, SourceResult, StremioStream } from "../core/types.ts";
import type { SourceRecord } from "../db/source-store.ts";
import {
  harness,
  INDEXER_SOURCE_ID,
  makeExecCtx,
  SAMPLE_META,
  seedAddon,
  T0,
  TEST_ORIGIN,
} from "./test-fakes.ts";

/** the descriptions of the real streams (status rows left out), sorted */
export const streamTitles = (streams: StremioStream[]) =>
  streams
    .filter((s) => !s.url?.includes("/status/"))
    .map((s) => s.description)
    .sort();

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface SlowSource {
  id: string;
  ms: number;
  results: SourceResult[];
}

export interface Slowness {
  metaMs?: number;
  /** the harness indexer first; more are added as configured sources */
  sources: SlowSource[];
  /** each cache-check request takes this long */
  checkMs?: number;
  /** which hashes are cached (default: all) */
  cached?: (hash: string) => boolean;
  /**
   * The account's debrid library: its listing takes `ms` from when it is started (by
   * `prepare` at the request's arrival, else by the search) and holds `results`.
   */
  library?: { ms: number; results: SourceResult[] };
}

export function sourceRecord(id: string, name: string, position: number): SourceRecord {
  return {
    id,
    kind: "torznab",
    name,
    enabled: true,
    position,
    config: { url: `https://${id}.example.com/torznab` },
    secretEnc: null,
    keyHint: null,
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0).toISOString(),
  };
}

export function release(title: string, infoHash: string, over: Partial<SourceResult> = {}) {
  const r: SourceResult = {
    infoHash,
    title,
    sizeBytes: 2_000_000_000,
    seeders: 10,
    origin: "idx",
    magnet: null,
    downloadUrl: null,
    ...over,
  };
  return r;
}

/**
 * An addon of its own: searches still running are shared per pool key in the isolate
 * (pool-cache.ts), so a test that left one running must not hand it to the next test.
 */
export function seedOwnAddon(h: ReturnType<typeof harness>) {
  return seedAddon(h.repo, { id: crypto.randomUUID() });
}

/**
 * crypto.subtle calls still running (key decryption, cache-key digests, torrent info hashes):
 * real work on Node's thread pool, not fake timers. Under load it takes real milliseconds, and
 * a clock moved meanwhile would charge them to the search as seconds of fake time.
 */
const realWork = new Set<Promise<unknown>>();
const SUBTLE_CALLS = ["decrypt", "digest", "encrypt", "importKey", "sign", "verify"] as const;
let tracking = false;

/** counts every crypto.subtle call into `realWork` (a pass-through, installed once) */
function trackRealWork() {
  if (tracking) return;
  tracking = true;
  const subtle = crypto.subtle as unknown as Record<
    string,
    ((...args: unknown[]) => Promise<unknown>) | undefined
  >;
  for (const name of SUBTLE_CALLS) {
    const original = subtle[name]?.bind(crypto.subtle);
    if (!original) continue;
    subtle[name] = (...args: unknown[]) => {
      const work = original(...args);
      realWork.add(work);
      const done = () => realWork.delete(work);
      work.then(done, done);
      return work;
    };
  }
}

/** moves fake time by `ms` once no real work is running: real work takes no fake time */
async function step(ms: number) {
  while (realWork.size > 0) {
    await Promise.allSettled(realWork);
    // what follows it runs before the clock moves (and may start more real work)
    await vi.advanceTimersByTimeAsync(0);
  }
  await vi.advanceTimersByTimeAsync(ms);
}

/** a harness (clock: Date.now, so fake timers move it) with slow meta, sources and check */
export function slowHarness(s: Slowness) {
  trackRealWork();
  const h = harness({ clock: () => Date.now() });
  s.sources.forEach((src, i) => {
    if (src.id !== INDEXER_SOURCE_ID) {
      h.repo.sourceStore.sources.set(src.id, sourceRecord(src.id, `Slow${i}`, i + 1));
    }
  });
  h.integ.resolveMeta.mockImplementation(async () => {
    await sleep(s.metaMs ?? 0);
    return SAMPLE_META;
  });
  const original = h.integ.factories.createSource.bind(h.integ.factories);
  h.integ.factories.createSource = (spec, ctx) => {
    const library = s.library;
    if (spec.id === LIBRARY_SOURCE_ID && library) {
      let listing: Promise<SourceResult[]> | null = null;
      const list = () => {
        listing ??= sleep(library.ms).then(() => library.results.map((r) => ({ ...r })));
        return listing;
      };
      return {
        id: spec.id,
        prepare: async () => {
          await list();
        },
        search: async () => {
          const items = await list();
          for (const r of items) if (r.infoHash) ctx.libraryHashes?.add(r.infoHash);
          return items;
        },
      };
    }
    const src = s.sources.find((x) => x.id === spec.id);
    if (!src) return original(spec, ctx);
    return {
      id: spec.id,
      search: async () => {
        await sleep(src.ms);
        return src.results.map((r) => ({ ...r }));
      },
    };
  };
  const cached = s.cached ?? (() => true);
  h.integ.availability.mockImplementation(async (hashes: string[]) => {
    await sleep(s.checkMs ?? 0);
    return new Map<string, Availability>(
      hashes.map((hash) => [
        hash,
        cached(hash)
          ? { cached: true, files: [{ id: "1", name: `${hash.slice(0, 4)}.mkv`, sizeBytes: 5 }] }
          : { cached: false },
      ]),
    );
  });
  return h;
}

/**
 * GETs `path` on the app, moving fake time in 10 ms steps until the response is out (never
 * while crypto.subtle work runs: see `step`).
 * `ms`: how long the answer took; `background()` lets the work left after it finish.
 */
export async function timedGet(
  h: ReturnType<typeof harness>,
  path: string,
  /** localhost for /api/* (the dev Access bypass) */
  origin = TEST_ORIGIN,
) {
  const exec = makeExecCtx();
  const start = Date.now();
  let doneAt: number | null = null;
  const answer = h.app.request(`${origin}${path}`, {}, h.env, exec.ctx);
  const pending = Promise.resolve(answer).then((res) => {
    doneAt = Date.now();
    return res;
  });
  while (doneAt === null && Date.now() - start < 60_000) await step(10);
  const res = await pending;
  return {
    res,
    ms: (doneAt ?? Date.now()) - start,
    /** runs the clock on until the search left running (waitUntil) is done */
    background: async () => {
      const from = Date.now();
      while (Date.now() - from < 30_000) await step(100);
      await exec.flush();
    },
  };
}
