/**
 * GET /u/:token/usenet/:hash/:name?n=<nzb>&s=&e=&f=&a=&d=&m= — plays a cached TorBox Usenet
 * item (usenet-streams.ts). Always 307: to TorBox's link, or to a status video. Cached only:
 * the NZB is added with add_only_if_cached, so a click never starts a real download.
 * Repeated player requests reuse the resolved link (the debrid link cache) and the play
 * event is recorded once per PLAY_DEDUPE_S, as for torrents.
 */
import type { ResolveResult, UsenetPlayTarget } from "../core/types.ts";
import type { Repo } from "../db/repo.ts";
import { isTorboxNzb, isUsenetHash } from "../debrid/torbox-usenet.ts";
import { errorMessage, redact } from "../lib/env.ts";
import { originOf, type C, type ServerCtx } from "./context.ts";
import { openAccount } from "./debrid-account.ts";
import { PLAY_DEDUPE_S, recordEvent, recordEventOnce } from "./events.ts";
import type { LoadAddon } from "./play.ts";
import { STATUS_VIDEOS, statusVideoFor } from "./status.ts";

const TITLE_ID_RE = /^(tt\d{1,10}|tmdb:\d{1,10}|tvdb:\d{1,10})$/;
const AIR_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function intParam(v: string | undefined): number | null {
  if (v === undefined || !/^\d{1,5}$/.test(v)) return null;
  return Number(v);
}

export function usenetPlayHandler(sc: ServerCtx, load: LoadAddon) {
  return async (c: C): Promise<Response | null> => {
    const found = await load(c);
    if (!found) return null;
    const { addon, repo } = found;
    const hash = (c.req.param("hash") ?? "").toLowerCase();
    const nzb = c.req.query("n") ?? "";
    if (!isUsenetHash(hash) || !isTorboxNzb(nzb)) return null;
    const name = c.req.param("name") ?? null;
    const season = intParam(c.req.query("s"));
    const episode = intParam(c.req.query("e"));
    const titleId = c.req.query("m");
    const airDate = c.req.query("d");
    const target: UsenetPlayTarget = {
      infoHash: hash,
      nzb,
      type: season !== null && episode !== null ? "series" : "movie",
      season,
      episode,
      fileId: c.req.query("f") || null,
      title: name,
      absoluteEpisode: intParam(c.req.query("a")),
      airDate: airDate && AIR_DATE_RE.test(airDate) ? airDate : null,
      clientIp: c.req.header("CF-Connecting-IP")?.trim() || null,
    };
    const fields = {
      mediaType: target.type,
      season,
      episode,
      imdbId: titleId && TITLE_ID_RE.test(titleId) ? titleId : null,
    };
    const result = await resolveUsenet(c, sc, repo, addon.debridAccountId, target);
    if (result.status === "ok") {
      const release = result.filename ?? name;
      recordEventOnce(
        c,
        sc,
        repo,
        addon,
        {
          ...fields,
          kind: "play",
          title: release ? sc.deps.engine.parseRelease(release).title || null : null,
          detail: release,
        },
        `play:${addon.id}:usenet-${hash}:${season ?? ""}:${episode ?? ""}`,
        PLAY_DEDUPE_S,
      );
    } else if (result.status === "error") {
      recordEvent(c, sc, repo, addon, { ...fields, kind: "error", detail: result.message });
    }
    c.header("Cache-Control", "no-store");
    if (result.status === "ok") return c.redirect(result.url, 307);
    return c.redirect(`${originOf(c)}${STATUS_VIDEOS[statusVideoFor(result)]}`, 307);
  };
}

/** Never throws; error messages are redacted. */
async function resolveUsenet(
  c: C,
  sc: ServerCtx,
  repo: Repo,
  accountId: string,
  target: UsenetPlayTarget,
): Promise<ResolveResult> {
  const opened = await openAccount(c.env, repo, accountId);
  if (!opened.ok) return { status: "error", message: opened.message };
  const { account } = opened;
  try {
    const usenet = sc.deps.integrations.createUsenetProvider?.(account.provider, account.apiKey, {
      selectFile: (files, t) => sc.deps.engine.selectFile(files, t),
      cache: c.env.CACHE,
    });
    if (!usenet) {
      return { status: "error", code: "subscription", message: "play failed: no Usenet access" };
    }
    const result = await usenet.resolve(target);
    if (result.status !== "error") return result;
    return {
      ...result,
      message: redact(`play failed: ${result.message}`, c.env, [account.apiKey]),
    };
  } catch (err) {
    return {
      status: "error",
      message: redact(`play failed: ${errorMessage(err)}`, c.env, [account.apiKey]),
    };
  }
}
