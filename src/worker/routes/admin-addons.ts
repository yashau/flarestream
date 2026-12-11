/**
 * Admin API: addons (one per person), their stats and a search preview.
 */
import { Hono } from "hono";
import {
  createAddonSchema,
  updateAddonSchema,
  type AddonDevices,
  type AddonStats,
  type DailyStat,
  type PreviewResult,
} from "@shared/api.ts";
import { DEFAULT_FILTERS, type FilterProfile } from "@shared/filters.ts";
import { EMPTY_SUMMARY, type AccountRecord, type AddonRecord, type Repo } from "../db/repo.ts";
import { coldKv } from "../lib/cold-kv.ts";
import { EncryptionKeyError, newId, newToken } from "../lib/crypto.ts";
import type { HonoEnv } from "../lib/env.ts";
import { STREAM_DEADLINE_MS } from "../deadline.ts";
import { SearchExplain } from "../explain.ts";
import { SearchTimings } from "../timings.ts";
import { searchStreams } from "../pipeline.ts";
import {
  capacityRefusal,
  defaultAccountName,
  initialMaxAddons,
  sealNewAccount,
} from "./account-capacity.ts";
import { apiError, isoNow, originOf, parseBody, type C, type ServerCtx } from "./context.ts";
import { isAdmin, ownerFilter, ownerForCreate, requireAdmin } from "../auth/users.ts";
import { openAddonAccount } from "./debrid-account.ts";
import { accountUsable, loadOwnership, ownerRef, visibleAddon } from "./ownership.ts";
import { addonDto } from "./dto.ts";
import { libraryMappingResponse } from "./library-diagnostic.ts";
import { sourceSummary } from "../sources/run.ts";

export const STATS_DEFAULT_DAYS = 30;
export const STATS_MAX_DAYS = 365;
export const RECENT_LIMIT = 25;
const DAY_MS = 86_400_000;

/** ISO timestamp of UTC midnight `days - 1` days before now (so `days` buckets incl. today). */
export function statsSince(nowMs: number, days: number): string {
  const today = Math.floor(nowMs / DAY_MS) * DAY_MS;
  return new Date(today - (days - 1) * DAY_MS).toISOString();
}

function fillDays(rows: DailyStat[], nowMs: number, days: number): DailyStat[] {
  const byDate = new Map(rows.map((r) => [r.date, r]));
  const start = Date.parse(statsSince(nowMs, days));
  const out: DailyStat[] = [];
  for (let i = 0; i < days; i++) {
    const date = new Date(start + i * DAY_MS).toISOString().slice(0, 10);
    out.push(byDate.get(date) ?? { date, searches: 0, plays: 0, errors: 0 });
  }
  return out;
}

export function addonRoutes(sc: ServerCtx) {
  const r = new Hono<HonoEnv>();

  /**
   * A template's filters when `ownerUserId`'s addon may use it: a builtin, or a stored
   * template of theirs (an admin may use any). undefined: no such template it may use.
   */
  async function templateFor(
    c: C,
    repo: Repo,
    templateId: string,
    ownerUserId: string,
  ): Promise<FilterProfile | undefined> {
    const builtin = sc.deps.builtinTemplates.find((t) => t.id === templateId);
    if (builtin) return builtin.filters;
    const t = await repo.getTemplate(templateId);
    if (!t || (!isAdmin(c) && t.ownerUserId !== ownerUserId)) return undefined;
    return t.filters;
  }

  async function one(c: C, repo: Repo, rec: AddonRecord) {
    const [stats, o] = await Promise.all([
      repo.summaryStats(statsSince(sc.now(), STATS_DEFAULT_DAYS), rec.id),
      loadOwnership(repo),
    ]);
    return addonDto(rec, originOf(c), stats.get(rec.id), {
      owner: ownerRef(o, rec.ownerUserId),
      accountUsable: accountUsable(o, rec.ownerUserId, rec.debridAccountId),
    });
  }

  r.get("/", async (c) => {
    const filter = ownerFilter(c);
    if (!filter.ok) return apiError(c, 403, "you can only list your own addons");
    const repo = sc.repo(c.env);
    const [addons, stats, o] = await Promise.all([
      repo.listAddons(),
      repo.summaryStats(statsSince(sc.now(), STATS_DEFAULT_DAYS)),
      loadOwnership(repo),
    ]);
    const origin = originOf(c);
    return c.json(
      addons
        .filter((a) => !filter.owner || a.ownerUserId === filter.owner)
        .map((a) =>
          addonDto(a, origin, stats.get(a.id), {
            owner: ownerRef(o, a.ownerUserId),
            accountUsable: accountUsable(o, a.ownerUserId, a.debridAccountId),
          }),
        ),
    );
  });

  r.post("/", async (c) => {
    const body = await parseBody(c, createAddonSchema);
    if (!body.ok) return body.res;
    const input = body.data;
    const repo = sc.repo(c.env);
    const owner = await ownerForCreate(c, repo, input.ownerUserId);
    if (!owner.ok) return apiError(c, owner.status, owner.error);
    const ownerUserId = owner.ownerUserId;
    if (
      input.debridAccountId !== undefined &&
      !(await repo.getUsableAccount(ownerUserId, input.debridAccountId))
    ) {
      return apiError(c, 400, "unknown debrid account");
    }
    let filters: FilterProfile = DEFAULT_FILTERS;
    const fromTemplate = input.templateId
      ? await templateFor(c, repo, input.templateId, ownerUserId)
      : undefined;
    // a stored template the owner may not use is refused even when filters are given
    if (input.templateId && !fromTemplate && (await repo.getTemplate(input.templateId))) {
      return apiError(c, 400, "unknown template");
    }
    if (input.filters) filters = input.filters;
    else if (input.templateId) {
      if (!fromTemplate) return apiError(c, 400, "unknown template");
      filters = fromTemplate;
    }
    const now = isoNow(sc);
    const rec: AddonRecord = {
      id: newId(),
      token: newToken(),
      name: input.name,
      recipient: input.recipient,
      note: input.note,
      enabled: true,
      debridAccountId: input.debridAccountId ?? "",
      templateId: input.templateId,
      filters,
      createdAt: now,
      updatedAt: now,
      lastSeenAt: null,
      ownerUserId,
    };
    if (input.newAccount) {
      const { provider, apiKey, name } = input.newAccount;
      let account: AccountRecord;
      try {
        account = await sealNewAccount(
          {
            name: name ?? defaultAccountName(input.recipient, provider),
            provider,
            apiKey,
            maxAddons: initialMaxAddons(provider),
            ownerUserId,
          },
          c.env.ENCRYPTION_KEY,
          now,
        );
      } catch (err) {
        if (err instanceof EncryptionKeyError) return apiError(c, 500, err.message);
        throw err;
      }
      rec.debridAccountId = account.id;
      // one transaction: a failed addon insert leaves no orphan account
      await repo.insertAccountWithAddon(account, rec);
    } else if (!(await repo.insertAddon(rec))) {
      // the capacity check runs inside the insert statement; explain why it refused
      const refusal = await capacityRefusal(repo, rec.debridAccountId);
      return apiError(c, refusal.status, refusal.message);
    }
    const o = await loadOwnership(repo);
    return c.json(
      addonDto(rec, originOf(c), EMPTY_SUMMARY, {
        owner: ownerRef(o, ownerUserId),
        accountUsable: true,
      }),
      201,
    );
  });

  r.get("/:id", async (c) => {
    const repo = sc.repo(c.env);
    const rec = await visibleAddon(c, repo, c.req.param("id"));
    if (!rec) return apiError(c, 404, "addon not found");
    return c.json(await one(c, repo, rec));
  });

  r.patch("/:id", async (c) => {
    const repo = sc.repo(c.env);
    const cur = await visibleAddon(c, repo, c.req.param("id"));
    if (!cur) return apiError(c, 404, "addon not found");
    const body = await parseBody(c, updateAddonSchema);
    if (!body.ok) return body.res;
    const patch = body.data;
    if (
      patch.debridAccountId !== undefined &&
      patch.debridAccountId !== cur.debridAccountId &&
      !(await repo.getUsableAccount(cur.ownerUserId, patch.debridAccountId))
    ) {
      return apiError(c, 400, "unknown debrid account");
    }
    if (
      patch.templateId &&
      patch.templateId !== cur.templateId &&
      (await repo.getTemplate(patch.templateId)) &&
      !(await templateFor(c, repo, patch.templateId, cur.ownerUserId))
    ) {
      return apiError(c, 400, "unknown template");
    }
    const next: AddonRecord = { ...cur, updatedAt: isoNow(sc) };
    if (patch.name !== undefined) next.name = patch.name;
    if (patch.recipient !== undefined) next.recipient = patch.recipient;
    if (patch.note !== undefined) next.note = patch.note;
    if (patch.enabled !== undefined) next.enabled = patch.enabled;
    if (patch.debridAccountId !== undefined) next.debridAccountId = patch.debridAccountId;
    if (patch.templateId !== undefined) next.templateId = patch.templateId;
    if (patch.filters !== undefined) next.filters = patch.filters;
    // moving to another account is only applied while it has room (checked in the update)
    if (!(await repo.updateAddon(next))) {
      if (!(await repo.getAddon(cur.id))) return apiError(c, 404, "addon not found");
      const refusal = await capacityRefusal(repo, next.debridAccountId);
      return apiError(c, refusal.status, refusal.message);
    }
    return c.json(await one(c, repo, next));
  });

  r.delete("/:id", async (c) => {
    const repo = sc.repo(c.env);
    const id = c.req.param("id");
    if (!(await visibleAddon(c, repo, id)) || !(await repo.deleteAddon(id))) {
      return apiError(c, 404, "addon not found");
    }
    return c.json({ ok: true as const });
  });

  r.post("/:id/rotate-token", async (c) => {
    const repo = sc.repo(c.env);
    const cur = await visibleAddon(c, repo, c.req.param("id"));
    if (!cur) return apiError(c, 404, "addon not found");
    const next = { ...cur, token: newToken(), updatedAt: isoNow(sc) };
    await repo.updateAddon(next);
    return c.json(await one(c, repo, next));
  });

  // the library catalog's title mapping, with a fresh lookup per unmapped item
  // (routes/library-diagnostic.ts): a diagnostic, admins only
  r.get("/:id/library-mapping", requireAdmin, (c) => libraryMappingResponse(c, sc));

  r.get("/:id/stats", async (c) => {
    const repo = sc.repo(c.env);
    const id = c.req.param("id");
    if (!(await visibleAddon(c, repo, id))) return apiError(c, 404, "addon not found");
    const q = c.req.query("days");
    const n = q === undefined ? STATS_DEFAULT_DAYS : Number(q);
    if (!Number.isInteger(n) || n < 1 || n > STATS_MAX_DAYS) {
      return apiError(c, 400, `days must be an integer between 1 and ${STATS_MAX_DAYS}`);
    }
    const nowMs = sc.now();
    const since = statsSince(nowMs, n);
    const [summary, queued, daily, recentPlays, recentErrors] = await Promise.all([
      repo.summaryStats(since, id),
      repo.countEvents(id, "queued", since),
      repo.dailyStats(id, since),
      repo.recentPlays(id, RECENT_LIMIT),
      repo.recentErrors(id, RECENT_LIMIT),
    ]);
    const res: AddonStats = {
      addonId: id,
      days: n,
      totals: { ...(summary.get(id) ?? EMPTY_SUMMARY) },
      queued,
      daily: fillDays(daily, nowMs, n),
      recentPlays,
      recentErrors,
    };
    return c.json(res);
  });

  // the devices (client IPs) that used this addon's URLs, newest first (routes/devices.ts)
  r.get("/:id/devices", async (c) => {
    const repo = sc.repo(c.env);
    const id = c.req.param("id");
    if (!(await visibleAddon(c, repo, id))) return apiError(c, 404, "addon not found");
    const res: AddonDevices = { addonId: id, devices: await repo.listDevices(id) };
    return c.json(res);
  });

  r.get("/:id/preview", async (c) => {
    const repo = sc.repo(c.env);
    const addon = await visibleAddon(c, repo, c.req.param("id"));
    if (!addon) return apiError(c, 404, "addon not found");
    const type = c.req.query("type");
    const id = c.req.query("id");
    if (!type || !id) return apiError(c, 400, "type and id query parameters are required");
    const req = sc.deps.integrations.parseMediaRequest(type, id);
    if (!req) return apiError(c, 400, "unsupported type or id");
    // what became of every candidate: a diagnostic, admins only (explain.ts)
    const explain = c.req.query("explain") === "1" ? new SearchExplain() : undefined;
    // per-stage timings (timings.ts) and the stream route's deadline (deadline.ts): admins only
    const timed = c.req.query("timings") === "1" || explain !== undefined;
    const deadline = c.req.query("deadline") === "1";
    // every KV cache bypassed (lib/cold-kv.ts): the stage times of a cold request
    const cold = c.req.query("cold") === "1";
    if ((explain || timed || deadline || cold) && !isAdmin(c)) {
      return apiError(c, 403, "explain, timings, deadline and cold are for admins only");
    }
    const started = sc.now();
    const timings = timed ? new SearchTimings(() => sc.now(), started) : undefined;
    // the same account resolution as the addon's own stream requests (grants, disabled owner)
    const opened = await openAddonAccount(c.env, repo, addon);
    if (!opened.ok) return apiError(c, 400, opened.message);
    const out = await searchStreams({
      addon,
      account: opened.account,
      req,
      env: cold ? { ...c.env, CACHE: coldKv() } : c.env,
      deps: sc.deps,
      origin: originOf(c),
      signal: c.req.raw.signal,
      useCache: false,
      failedHashes: (hashes) => repo.failedHashes(hashes, new Date(sc.now()).toISOString()),
      repo,
      now: () => sc.now(),
      explain,
      timings,
      ...(deadline ? { deadlineAt: started + STREAM_DEADLINE_MS } : {}),
    });
    const res: PreviewResult = {
      id,
      title: out.meta?.title ?? null,
      tookMs: Math.max(0, sc.now() - started),
      totalFound: out.totalFound,
      streams: out.previewRows,
      // per-source counts first ("learned 12, torznab:Jackett 30, …"), then the problems
      warnings: [
        ...(out.sourceRuns?.length ? [`sources: ${sourceSummary(out.sourceRuns)}`] : []),
        ...out.warnings,
      ],
      ...(explain ? { explain: explain.result() } : {}),
      ...(timings ? { timings: timings.result() } : {}),
      ...(deadline ? { partial: out.partial } : {}),
    };
    return c.json(res);
  });

  return r;
}
