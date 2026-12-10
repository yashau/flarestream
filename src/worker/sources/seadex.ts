/**
 * SeaDex (seadex.moe): hand-curated best releases per anime, keyed by AniList id.
 * API (PocketBase): GET {url}/api/collections/entries/records?filter=(alID=<id>)&expand=trs
 *   → {items: [{alID, incomplete, notes, expand: {trs: [{releaseGroup, tracker, infoHash,
 *      isBest, dualAudio, url, tags, files: [{name, length}]}]}}]}
 * Torrents on private trackers have infoHash "<redacted>": they are skipped as results but
 * their groups still count as hints (bestGroups).
 */
import {
  SEADEX_DEFAULT_URL,
  SOURCE_CONFIG_SCHEMAS,
  SOURCE_TIMEOUT_DEFAULT_MS,
  type SourceConfigOf,
} from "@shared/sources.ts";
import { anilistForSeason, createAnimeIdResolver } from "../anime/ids.ts";
import type {
  MediaMeta,
  MediaRequest,
  SourceContext,
  SourceProvider,
  SourceResult,
} from "../core/types.ts";
import { fetchJson } from "../lib/http.ts";
import type { RankHintProvider } from "./hints.ts";
import { normalizeInfoHash } from "./infohash.ts";
import type { SourceFactory } from "./registry.ts";

/** key prefix of this source's cache entries: bump its version when the stored data changes (cache-shapes.test.ts) */
export const SEADEX_CACHE_PREFIX = "seadex:v1:";

/** curated lists change rarely */
export const SEADEX_CACHE_TTL_S = 12 * 3600;

const VIDEO = /\.(mkv|mp4|avi|m2ts|ts|webm)$/i;

export interface SeadexFile {
  name: string;
  length: number;
}

export interface SeadexTorrent {
  releaseGroup: string;
  tracker: string;
  /** lowercase hex, or null for private-tracker torrents */
  infoHash: string | null;
  isBest: boolean;
  dualAudio: boolean;
  files: SeadexFile[];
}

/** Release groups SeaDex recommends for one AniList id (ranking hints). */
export interface SeadexHints {
  /** groups with a torrent marked best */
  best: string[];
  /** groups listed only as alternatives */
  alternatives: string[];
}

interface RawTorrent {
  releaseGroup?: string;
  tracker?: string;
  infoHash?: string;
  isBest?: boolean;
  dualAudio?: boolean;
  files?: { name?: string; length?: number }[];
}
interface RawEntry {
  alID?: number;
  expand?: { trs?: RawTorrent[] };
}

export function parseSeadexEntries(data: unknown, anilistId: number): SeadexTorrent[] {
  const items = (data as { items?: RawEntry[] } | null)?.items;
  if (!Array.isArray(items)) return [];
  const out: SeadexTorrent[] = [];
  for (const entry of items) {
    if (entry?.alID !== anilistId) continue;
    for (const t of entry.expand?.trs ?? []) {
      out.push({
        releaseGroup: (t.releaseGroup ?? "").trim(),
        tracker: (t.tracker ?? "").trim(),
        infoHash: normalizeInfoHash(t.infoHash),
        isBest: t.isBest === true,
        dualAudio: t.dualAudio === true,
        files: (t.files ?? [])
          .filter((f) => typeof f?.name === "string")
          .map((f) => ({ name: f.name as string, length: Math.max(0, f.length ?? 0) })),
      });
    }
  }
  return out;
}

export function hintsFrom(torrents: SeadexTorrent[]): SeadexHints {
  const best = new Set<string>();
  const all = new Set<string>();
  for (const t of torrents) {
    if (!t.releaseGroup) continue;
    all.add(t.releaseGroup);
    if (t.isBest) best.add(t.releaseGroup);
  }
  return { best: [...best], alternatives: [...all].filter((g) => !best.has(g)) };
}

const basename = (p: string) => p.split("/").pop() ?? p;

/**
 * A parseable release name. One video file: its name. Several: "[Group] <title> [Batch]"
 * plus the quality brackets of the first file ("(WEB HEVC 1080p)", "[Dual Audio]"), so the
 * engine sees a complete pack and picks the episode file at play time.
 */
export function seadexTitle(t: SeadexTorrent, meta: MediaMeta): string {
  const videos = t.files.filter((f) => VIDEO.test(f.name));
  const first = videos[0] ?? t.files[0];
  if (videos.length === 1 && first) return basename(first.name);
  const hints = [...basename(first?.name ?? "").matchAll(/[[(]([^\])]*)[\])]/g)]
    .map((m) => m[1]?.trim() ?? "")
    // skip the group itself, CRC32 checksums and bare episode numbers
    .filter((h) => h && h !== t.releaseGroup && !/^[0-9a-f]{8}$/i.test(h) && !/^\d+$/.test(h))
    .map((h) => `[${h}]`);
  if (t.dualAudio && !hints.some((h) => /dual|multi[- ]?audio/i.test(h))) {
    hints.push("[Dual Audio]");
  }
  const group = t.releaseGroup ? `[${t.releaseGroup}] ` : "";
  return `${group}${meta.title} [Batch] ${hints.join(" ")}`.trim();
}

export interface SeadexSource extends SourceProvider {
  /** recommended groups for an AniList id (empty when SeaDex has no entry) */
  bestGroups(anilistId: number, signal?: AbortSignal): Promise<SeadexHints>;
}

/**
 * AniList id of the request: from the meta (kitsu requests), else from the series' TVDB id
 * and season through the anime id index, only when that index is already built (no download).
 */
export async function anilistIdFor(
  ctx: Pick<SourceContext, "fetch" | "cache">,
  meta: MediaMeta,
  req: MediaRequest,
): Promise<number | null> {
  if (meta.anilistId != null) return meta.anilistId;
  const tvdbId = meta.tvdbId ?? req.tvdbId;
  if (req.type !== "series" || req.season === null || !tvdbId) return null;
  const ids = createAnimeIdResolver({ store: ctx.cache, fetch: ctx.fetch });
  const entries = await ids.byTvdb(tvdbId, { readOnly: true });
  return anilistForSeason(entries, req.season, req.episode);
}

/** Rank hint (hints.ts): SeaDex's best groups first, then its alternatives. */
export const seadexRankHint: RankHintProvider = async (spec, ctx, meta, req, signal) => {
  const config = SOURCE_CONFIG_SCHEMAS.seadex.safeParse(spec.config);
  if (!config.success) return null;
  const anilistId = await anilistIdFor(ctx, meta, req);
  if (anilistId == null) return null;
  const groups = await createSeadexClient(config.data, ctx, spec.name).bestGroups(
    anilistId,
    signal,
  );
  return groups.best.length + groups.alternatives.length > 0 ? { preferGroups: groups } : null;
};

/** Registry factory (see registry.ts). */
export const createSeadexSource: SourceFactory<"seadex"> = (config, _secret, ctx, spec) => ({
  ...createSeadexClient(config, ctx, spec.name),
  id: spec.id,
});

/** The SeaDex client: a SourceProvider plus bestGroups() for ranking hints. */
export function createSeadexClient(
  config: SourceConfigOf<"seadex">,
  ctx: Pick<SourceContext, "fetch" | "cache">,
  name = "SeaDex",
): SeadexSource {
  const base = (config.url ?? SEADEX_DEFAULT_URL).trim().replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? SOURCE_TIMEOUT_DEFAULT_MS;

  async function torrents(anilistId: number, signal?: AbortSignal): Promise<SeadexTorrent[]> {
    const key = `${SEADEX_CACHE_PREFIX}${anilistId}`;
    const cached = await ctx.cache.get<SeadexTorrent[]>(key, { results: true });
    if (cached) return cached;
    const url = new URL(`${base}/api/collections/entries/records`);
    url.searchParams.set("filter", `(alID=${anilistId})`);
    url.searchParams.set("expand", "trs");
    const data = await fetchJson<unknown>(url.toString(), {
      fetch: ctx.fetch,
      signal,
      timeoutMs,
      retries: 1,
      label: name,
    });
    const list = parseSeadexEntries(data, anilistId);
    await ctx.cache.put(key, list, SEADEX_CACHE_TTL_S);
    return list;
  }

  return {
    id: "seadex",
    async bestGroups(anilistId, signal) {
      return hintsFrom(await torrents(anilistId, signal));
    },
    async search(meta, req, signal) {
      const anilistId = await anilistIdFor(ctx, meta, req);
      if (anilistId == null) return [];
      const out: SourceResult[] = [];
      for (const t of await torrents(anilistId, signal)) {
        if (!t.infoHash) continue; // private tracker: no public hash
        const videos = t.files.filter((f) => VIDEO.test(f.name));
        const size = t.files.reduce((n, f) => n + f.length, 0);
        out.push({
          infoHash: t.infoHash,
          title: seadexTitle(t, meta),
          sizeBytes: size > 0 ? size : null,
          seeders: null,
          origin: t.tracker || name,
          magnet: null,
          downloadUrl: null,
          ...(t.files.length === 1 && videos.length === 1 ? { fileIdx: 0 } : {}),
        });
      }
      return out;
    },
  };
}
