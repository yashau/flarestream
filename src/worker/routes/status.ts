/**
 * Telling the person what went wrong, inside their player:
 * - status videos (public/status/, made by scripts/make-status-videos.mjs) that the play
 *   route redirects to instead of a stream it can't serve;
 * - status rows: one clearly labelled stream in the list instead of an empty list (bad
 *   debrid key, expired plan, provider down, everything filtered out, nothing found, addon
 *   switched off). Clicking a row plays the matching status video, never a real stream.
 * Texts are short and fixed: no provider messages, ids, keys or URLs ever reach them.
 */
import type { DebridProviderId } from "@shared/api.ts";
import type { ResolveErrorCode, ResolveResult, StremioStream } from "../core/types.ts";
import { PROVIDER_NAMES } from "../debrid/common.ts";

/** Progress steps with their own "downloading" video (rounded down; below the first: none). */
export const PROGRESS_STEPS = [10, 20, 30, 40, 50, 60, 70, 80, 90] as const;
type ProgressVideo = `downloading${(typeof PROGRESS_STEPS)[number]}`;

const progressVideos = Object.fromEntries(
  PROGRESS_STEPS.map((p) => [`downloading${p}`, `/status/downloading-${p}-v1.mp4`]),
) as Record<ProgressVideo, string>;

/** Static status videos (scripts/make-status-videos.mjs). Bump the -vN suffix when changed. */
export const STATUS_VIDEOS = {
  downloading: "/status/downloading-v1.mp4",
  unavailable: "/status/unavailable-v1.mp4",
  busy: "/status/busy-v1.mp4",
  error: "/status/error-v1.mp4",
  invalidKey: "/status/invalid-key-v1.mp4",
  subscription: "/status/subscription-v1.mp4",
  noSlot: "/status/no-slot-v1.mp4",
  hourlyLimit: "/status/hourly-limit-v1.mp4",
  down: "/status/down-v1.mp4",
  disabled: "/status/disabled-v1.mp4",
  notFound: "/status/not-found-v1.mp4",
  filtered: "/status/filtered-v1.mp4",
  ...progressVideos,
} as const;
export type StatusVideo = keyof typeof STATUS_VIDEOS;

const VIDEO_BY_CODE: Record<ResolveErrorCode, StatusVideo> = {
  not_cached: "unavailable",
  no_file: "unavailable",
  blocked: "unavailable",
  uncached_limit: "busy",
  account_limit: "busy",
  rate_limited: "busy",
  no_slot: "noSlot",
  person_limit: "hourlyLimit",
  auth: "invalidKey",
  subscription: "subscription",
  network: "down",
  failed: "error",
  provider: "error",
};

/** The "downloading" video for a progress percentage (rounded down to PROGRESS_STEPS). */
export function downloadingVideo(progress: number | null): StatusVideo {
  if (progress === null || !Number.isFinite(progress)) return "downloading";
  const step = [...PROGRESS_STEPS].reverse().find((s) => progress >= s);
  return step === undefined ? "downloading" : `downloading${step}`;
}

/** Which status video explains a non-ok result. */
export function statusVideoFor(result: Exclude<ResolveResult, { status: "ok" }>): StatusVideo {
  if (result.status === "downloading") return downloadingVideo(result.progress);
  return (result.code && VIDEO_BY_CODE[result.code]) || "error";
}

/** Why a stream list has (or leads with) a status row. */
export type StreamNotice =
  | { kind: "debrid"; code: ResolveErrorCode; provider: DebridProviderId }
  | { kind: "filtered"; found: number }
  | { kind: "not-found" }
  /**
   * the search was cut short by the deadline (the title's first search); it goes on. Alone:
   * nothing found yet. `more`: the row after a cut-short list (more may come). `movie`: the
   * request was a movie, not an episode.
   */
  | { kind: "searching"; more?: boolean; movie?: boolean }
  | { kind: "no-account" }
  | { kind: "disabled" };

/** debrid problems that break every stream, so they lead even a non-empty list */
const BLOCKING_CODES: ReadonlySet<ResolveErrorCode> = new Set(["auth", "subscription"]);

/**
 * The notice for a finished search, or null when the list speaks for itself.
 * `found` counts results that matched the title (before the addon's filters).
 */
export function searchNotice(out: {
  streams: number;
  found: number;
  debridIssue?: ResolveErrorCode;
  provider: DebridProviderId;
  /** cut short by the deadline: an empty list means "not yet", not "nothing" */
  partial?: boolean;
  /** the request was a movie (the texts say "movie", not "episode") */
  movie?: boolean;
}): StreamNotice | null {
  const { debridIssue: code, provider } = out;
  if (code && (out.streams === 0 || BLOCKING_CODES.has(code))) {
    return { kind: "debrid", code, provider };
  }
  if (out.streams > 0) return null;
  if (out.partial) return { kind: "searching", ...(out.movie ? { movie: true } : {}) };
  return out.found > 0 ? { kind: "filtered", found: out.found } : { kind: "not-found" };
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** [title, explanation, video] for a notice */
function noticeText(n: StreamNotice): [string, string, StatusVideo] {
  switch (n.kind) {
    case "disabled":
      return [
        "This addon is switched off",
        "Ask the person who shared it with you to turn it back on.",
        "disabled",
      ];
    case "no-account":
      return [
        "No working debrid account",
        "This addon's debrid account is missing. Ask the person who shared it with you.",
        "error",
      ];
    case "not-found":
      return [
        "No streams found",
        "None of the sources had this title. Try again later.",
        "notFound",
      ];
    case "searching":
      return n.more
        ? ["More results are still loading", "Reopen in about 15 s for the full list.", "busy"]
        : [
            `First search for this ${n.movie ? "movie" : "episode"}`,
            "It keeps running in the background. Go back and reopen it in about 15 s for the full list.",
            "busy",
          ];
    case "filtered":
      return [
        "All streams filtered out",
        `Found ${plural(n.found, "result")}, but this addon's filters hid all of them.`,
        "filtered",
      ];
    case "debrid":
      return debridText(n.code, PROVIDER_NAMES[n.provider]);
  }
}

function debridText(code: ResolveErrorCode, name: string): [string, string, StatusVideo] {
  const video = VIDEO_BY_CODE[code];
  switch (code) {
    case "auth":
      return [
        `${name} key rejected`,
        `${name} didn't accept this addon's key. Ask the person who shared it to update it.`,
        video,
      ];
    case "subscription":
      return [
        `${name} subscription expired`,
        `The ${name} plan behind this addon has run out. Ask the person who shared it to renew it.`,
        video,
      ];
    case "rate_limited":
      return [
        `${name} is busy`,
        `${name} is limiting requests right now. Try again in a minute.`,
        video,
      ];
    case "network":
      return [`${name} is down`, `${name} isn't responding. Try again in a few minutes.`, video];
    default:
      return [
        `${name} had a problem`,
        `${name} couldn't check these streams. Try again in a few minutes.`,
        "down",
      ];
  }
}

/** The stream row for a notice: plays the matching status video. */
export function noticeStream(n: StreamNotice, origin: string, addonName: string): StremioStream {
  const [title, text, video] = noticeText(n);
  const info = n.kind === "filtered" || n.kind === "not-found" || n.kind === "searching";
  return {
    name: `${addonName}\n${info ? "ℹ️ Info" : "⚠️ Error"}`,
    description: `${title}\n${text}`,
    url: `${origin}${STATUS_VIDEOS[video]}`,
  };
}
