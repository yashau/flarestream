/**
 * The admin preview's explanation (GET /api/addons/:id/preview?explain=1): what became of
 * every candidate of one search, stage by stage (pipeline.ts calls these hooks only when an
 * explanation was asked for, so a normal search pays nothing).
 *
 * One row per candidate: per info hash (every source that returned it merged into one row),
 * or per result whose hash was never known. Each stage that lets a candidate go sets its fate:
 * no match -> a filter rule or the cache check's budget (check-select.ts) -> no hash -> not
 * cached / a filter rule -> twin of another stream -> the pool's size -> failed -> the addon's
 * limits -> shown. A checked torrent whose listed files hold nothing for the request is a no
 * match again, with the reason.
 *
 * Only what the admin UI already shows per stream goes out (names, sizes, hashes, source
 * names): no URLs, keys or tokens. The list is bounded (PREVIEW_EXPLAIN_MAX_ROWS).
 */
import {
  PREVIEW_EXPLAIN_MAX_ROWS,
  PREVIEW_FATES,
  type PreviewExplain,
  type PreviewExplainRow,
  type PreviewFate,
} from "@shared/api.ts";
import { SOURCE_LABELS, type FilterProfile, type Source } from "@shared/filters.ts";
import type { Candidate, MediaMeta, MediaRequest, SourceResult } from "./core/types.ts";
import { ruleDropReason } from "./engine/filter.ts";
import { collapseGroups } from "./sources/same-release.ts";
import type { ServeLimits, StreamPool } from "./stream-pool.ts";

type Row = PreviewExplainRow;

const keyOf = (c: Pick<Candidate, "infoHash">) => c.infoHash.toLowerCase();
const pendingKey = (i: number) => `pending:${i}`;
const pad = (n: number) => String(n).padStart(2, "0");

export class SearchExplain {
  private readonly rows = new Map<string, Row>();

  private row(key: string): Row | undefined {
    return this.rows.get(key);
  }

  private set(key: string, fate: PreviewFate, detail: string | null = null) {
    const r = this.row(key);
    if (r) {
      r.fate = fate;
      r.detail = detail;
    }
  }

  /** every source result: no match until the match stage says otherwise */
  found(results: readonly SourceResult[]) {
    results.forEach((r, i) => {
      const key = r.infoHash?.toLowerCase() ?? pendingKey(i);
      const prev = this.rows.get(key);
      if (prev) {
        for (const o of r.origins ?? [r.origin]) {
          if (!prev.origins.includes(o)) prev.origins.push(o);
        }
        return;
      }
      this.rows.set(key, {
        release: r.title,
        infoHash: r.infoHash?.toLowerCase() ?? null,
        origins: [...(r.origins ?? [r.origin])],
        sizeBytes: r.sizeBytes,
        fileName: null,
        fileSizeBytes: null,
        resolution: null,
        cached: null,
        inLibrary: false,
        fate: "no-match",
        detail: null,
        rank: null,
      });
    });
  }

  /**
   * The filters and what the cache check takes (pipeline step 4): `matching` went in, `pre`
   * came out. Dropped kept items are explained by the rule that dropped them, else by
   * `budgetCut` (check-select.ts: its place in its resolution, and the cap, list or budget
   * that better releases already fill); dropped twins by their kept item.
   */
  prefiltered(
    matching: readonly Candidate[],
    pre: readonly Candidate[],
    profile: FilterProfile,
    req: MediaRequest,
    meta: MediaMeta,
    budgetCut: ReadonlyMap<string, string>,
  ) {
    for (const c of matching) {
      const r = this.row(keyOf(c));
      if (r) {
        r.resolution = c.parsed.resolution;
        r.fate = "prefilter-cap";
      }
    }
    const passed = new Set(pre.map(keyOf));
    for (const [kept, ...twins] of collapseGroups([...matching])) {
      if (!kept) continue;
      const rule = passed.has(keyOf(kept)) ? null : ruleDropReason(kept, profile, req, meta);
      if (!passed.has(keyOf(kept))) {
        if (rule) this.set(keyOf(kept), "dropped", rule);
        else this.set(keyOf(kept), "prefilter-cap", budgetCut.get(keyOf(kept)) ?? "not checked");
      }
      for (const t of twins) {
        if (passed.has(keyOf(t))) continue;
        if (rule) this.set(keyOf(t), "dropped", rule);
        else this.set(keyOf(t), "twin", `same release as ${kept.result.title}`);
      }
    }
    for (const c of pre) this.set(keyOf(c), "no-hash");
  }

  /** Hashes resolved for the pre-filtered results: a resolved one moves to its hash's row. */
  resolved(pre: readonly Candidate[], resolved: readonly SourceResult[]) {
    for (const c of pre) {
      const key = keyOf(c);
      if (!key.startsWith("pending:")) continue;
      const r = this.row(key);
      const hit = resolved.find(
        (x) =>
          x.infoHash &&
          x.title === c.result.title &&
          x.downloadUrl === c.result.downloadUrl &&
          x.magnet === c.result.magnet,
      );
      if (!r || !hit?.infoHash) continue;
      const hash = hit.infoHash.toLowerCase();
      this.rows.delete(key);
      const existing = this.row(hash);
      if (existing) {
        for (const o of r.origins) if (!existing.origins.includes(o)) existing.origins.push(o);
        existing.resolution ??= r.resolution;
      } else {
        this.rows.set(hash, { ...r, infoHash: hash });
      }
    }
  }

  /** after the debrid check: what it said, and the file it picked */
  checked(candidates: readonly Candidate[]) {
    for (const c of candidates) {
      const r = this.row(keyOf(c));
      if (!r) continue;
      r.release = c.result.title;
      r.resolution = c.parsed.resolution;
      r.cached = c.cached;
      r.inLibrary = c.inLibrary === true;
      r.fileName = c.file?.name ?? null;
      r.fileSizeBytes = c.file?.sizeBytes ?? null;
      for (const o of c.result.origins ?? []) if (!r.origins.includes(o)) r.origins.push(o);
      // until the ranking says otherwise
      r.fate = "pool-cap";
      r.detail = null;
    }
  }

  /**
   * Checked torrents whose listed files hold nothing for the request (`noFile`: hash -> how
   * many files were listed): no match, at file level ("[第01-03集]" packs asked for E08).
   */
  noFile(
    candidates: readonly Candidate[],
    noFile: ReadonlyMap<string, number>,
    req: Pick<MediaRequest, "type" | "season" | "episode">,
  ) {
    const wanted =
      req.type === "series" && req.season !== null && req.episode !== null
        ? `S${pad(req.season)}E${pad(req.episode)}`
        : "the request";
    for (const c of candidates) {
      const files = noFile.get(c.infoHash);
      if (files === undefined) continue;
      this.set(keyOf(c), "no-match", `no file for ${wanted} among its ${files} files`);
    }
  }

  /** the final filter + rank: same-release groups, and the kept items that made the pool */
  ranked(
    groups: readonly Candidate[][],
    final: readonly Candidate[],
    profile: FilterProfile,
    req: MediaRequest,
    meta: MediaMeta,
    poolCut: ReadonlyMap<string, string>,
  ) {
    const inPool = new Set(final.map(keyOf));
    for (const [kept, ...twins] of groups) {
      if (!kept) continue;
      for (const t of twins)
        this.set(keyOf(t), "twin", `same file or release as ${kept.result.title}`);
      if (inPool.has(keyOf(kept))) continue;
      const rule = ruleDropReason(kept, profile, req, meta);
      if (rule === "uncached") this.set(keyOf(kept), "not-cached");
      else if (rule) this.set(keyOf(kept), "dropped", rule);
      else {
        const why = poolCut.get(keyOf(kept));
        // not in the rank cut: maxPerLanguage, or the room made for the pinned pack
        this.set(keyOf(kept), "pool-cap", why ?? "past the per-language limit or the pinned pack");
      }
    }
  }

  /**
   * Serving: `pool` as ranked, `usable` without the failed hashes, `served` after the
   * addon's limits. Unserved kept entries are capped, with the limit that cut them.
   */
  served(pool: StreamPool, usable: StreamPool, served: StreamPool, limits: ServeLimits) {
    const usableKeys = new Set(usable.candidates.map(keyOf));
    for (const c of pool.candidates) {
      if (!usableKeys.has(keyOf(c))) this.set(keyOf(c), "failed");
    }
    const shown = new Set(served.candidates.map(keyOf));
    /** served streams per resolution (the limit), ranked streams per resolution (the place) */
    const perRes = new Map<string, number>();
    const seenRes = new Map<string, number>();
    /** the same per release source */
    const perSource = new Map<Source, number>();
    const seenSource = new Map<Source, number>();
    const maxSource = limits.maxPerSource ?? 0;
    const groupsSeen = new Set<number>();
    let rank = 0;
    let taken = 0;
    usable.candidates.forEach((c, i) => {
      const group = usable.groups[i];
      if (group !== undefined && groupsSeen.has(group)) return;
      if (group !== undefined) groupsSeen.add(group);
      const key = keyOf(c);
      const r = this.row(key);
      rank++;
      if (r) r.rank = rank;
      const res = c.parsed.resolution;
      const n = perRes.get(res) ?? 0;
      const place = (seenRes.get(res) ?? 0) + 1;
      seenRes.set(res, place);
      const source = c.parsed.source;
      const m = perSource.get(source) ?? 0;
      const sourcePlace = (seenSource.get(source) ?? 0) + 1;
      seenSource.set(source, sourcePlace);
      if (shown.has(key)) {
        perRes.set(res, n + 1);
        perSource.set(source, m + 1);
        taken++;
        this.set(key, "shown");
      } else if (limits.maxPerResolution > 0 && n >= limits.maxPerResolution) {
        this.set(key, "capped", `#${place} at ${res}; at most ${limits.maxPerResolution} each`);
      } else if (maxSource > 0 && m >= maxSource) {
        const label = SOURCE_LABELS[source];
        this.set(key, "capped", `#${sourcePlace} ${label}; at most ${maxSource} per source`);
      } else {
        this.set(key, "capped", `${taken} streams already; at most ${limits.maxResults}`);
      }
    });
    // a twin served in place of its failed kept stream
    for (const c of served.candidates) this.set(keyOf(c), "shown");
  }

  result(max = PREVIEW_EXPLAIN_MAX_ROWS): PreviewExplain {
    const order = (f: PreviewFate) => PREVIEW_FATES.indexOf(f);
    const rows = [...this.rows.values()].sort(
      (a, b) =>
        order(a.fate) - order(b.fate) ||
        (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER) ||
        (b.fileSizeBytes ?? b.sizeBytes ?? 0) - (a.fileSizeBytes ?? a.sizeBytes ?? 0),
    );
    return { rows: rows.slice(0, max), total: rows.length, truncated: rows.length > max };
  }
}
