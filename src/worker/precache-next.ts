/**
 * "Prepare the next episode" (filter profile precacheNext, opt-in per addon). After episode N
 * of a series plays, in the background:
 *   - the played release also holds N+1 (season pack, multi-episode): nothing to do;
 *   - otherwise the addon's own stream list for N+1 is computed (which also warms its cache)
 *     and its first entry is looked at: cached, or of unknown state (Real-Debrid): nothing to
 *     do; not cached on TorBox: queued like a click on it would, so it counts toward the
 *     person's hourly allowance (a 'queued' event) and the debrid layer checks the account's
 *     free slots and hourly budget. Real-Debrid is never asked to download anything.
 */
import type { MediaRequest, ParsedRelease } from "./core/types.ts";
import type { AddonRecord, Repo } from "./db/repo.ts";
import { debridCapabilities } from "./debrid/registry.ts";
import type { AppDeps } from "./deps.ts";
import type { AppEnv } from "./lib/env.ts";
import { pinSince } from "./pack-pin.ts";
import { searchStreams } from "./pipeline.ts";
import { openAddonAccount } from "./routes/debrid-account.ts";

export type PrecacheOutcome =
  /** the addon has it switched off */
  | "off"
  /** the played release covers the next episode too */
  | "same-pack"
  /** no next episode found (not aired, no results, unmappable id) */
  | "no-next"
  /** the next episode's first stream is already cached / ready */
  | "cached"
  /** its cache state can't be known (Real-Debrid) or the provider never downloads */
  | "unknown"
  /** the person used up their hourly allowance of new downloads */
  | "person-limit"
  /** a download was queued for it */
  | "queued"
  /** it is already downloading */
  | "downloading"
  /** the account or the debrid service failed (slots busy, budget, errors) */
  | "failed";

export interface PrecacheInput {
  addon: AddonRecord;
  repo: Repo;
  env: AppEnv;
  deps: AppDeps;
  origin: string;
  now: () => number;
  background?: (work: () => Promise<unknown>) => void;
  /** the played episode: title id as in play URLs ("tt1", "tmdb:5", "tvdb:7") */
  titleId: string;
  season: number;
  episode: number;
  /** release (torrent) name of what was played */
  release: string | null;
  /** whether the person may start another download this hour */
  underPersonCap: () => Promise<boolean>;
}

/** the release holds this episode as well (season pack / complete series / multi-episode) */
export function coversEpisode(parsed: ParsedRelease, season: number, episode: number): boolean {
  if (parsed.isComplete && parsed.seasons.length === 0) return true;
  if (!parsed.seasons.includes(season)) return false;
  return parsed.episodes.length === 0 ? parsed.isPack : parsed.episodes.includes(episode);
}

export async function precacheNext(p: PrecacheInput): Promise<PrecacheOutcome> {
  const { addon, repo, env, deps } = p;
  if (addon.filters.precacheNext !== true) return "off";
  const next = p.episode + 1;
  if (p.release && coversEpisode(deps.engine.parseRelease(p.release), p.season, next)) {
    return "same-pack";
  }
  const req: MediaRequest | null = deps.integrations.parseMediaRequest(
    "series",
    `${p.titleId}:${p.season}:${next}`,
  );
  if (!req) return "no-next";
  const opened = await openAddonAccount(env, repo, addon);
  if (!opened.ok) return "failed";
  const { account } = opened;
  const out = await searchStreams({
    addon,
    account,
    req,
    env,
    deps,
    origin: p.origin,
    now: p.now,
    background: p.background,
    failedHashes: (hashes) => repo.failedHashes(hashes, new Date(p.now()).toISOString()),
    repo,
    packPin: (titleId) => repo.packPin(addon.id, titleId, pinSince(p.now())),
  });
  const hash = out.hashes[0];
  const top = out.previewRows[0];
  if (!hash || !top) return "no-next";
  if (top.cached === true) return "cached";
  if (top.cached === null || !debridCapabilities(account.provider).uncachedDownloads) {
    return "unknown";
  }
  if (!(await p.underPersonCap())) return "person-limit";
  const debrid = deps.integrations.createDebridProvider(account.provider, account.apiKey, {
    selectFile: (files, t) => deps.engine.selectFile(files, t),
    cache: env.CACHE,
  });
  const result = await debrid.resolve({
    infoHash: hash,
    type: "series",
    season: p.season,
    episode: next,
    title: top.release,
    absoluteEpisode: null,
    airDate: null,
    allowUncached: true,
  });
  if (result.status === "ok") return "cached";
  if (result.status === "error") return "failed";
  if (!result.queued) return "downloading";
  // counts toward the person's hourly allowance, like a click on an uncached stream
  await repo.insertEvent({
    addonId: addon.id,
    kind: "queued",
    at: new Date(p.now()).toISOString(),
    mediaType: "series",
    imdbId: p.titleId,
    season: p.season,
    episode: next,
    title: out.meta?.title ?? null,
    detail: top.release,
  });
  return "queued";
}
