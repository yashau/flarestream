/**
 * In-memory Repo for tests (same semantics as D1Repo, incl. the FK on debrid accounts,
 * the unique addon token and the per-account addon capacity).
 */
import type {
  AddonSummaryStats,
  DailyStat,
  DebridProviderId,
  EventKind,
  PlayEvent,
} from "@shared/api.ts";
import type { SourceLastTest } from "@shared/sources.ts";
import type {
  AccountRecord,
  AddonRecord,
  EventInput,
  FailedHashRecord,
  Repo,
  TemplateRecord,
} from "./repo.ts";
import { MemoryLearnedStore, type LearnedEntry, type LearnedQuery } from "./learned-store.ts";
import {
  MemoryLibraryStore,
  type LibraryAddRecord,
  type LibraryCleanupSetting,
} from "./library-store.ts";
import { MemoryDeviceStore, type DeviceSighting } from "./device-store.ts";
import { MemoryPackPinStore } from "./pack-pin-store.ts";
import { MemorySourceStore, type SourceRecord } from "./source-store.ts";

export class MemoryRepo implements Repo {
  accounts = new Map<string, AccountRecord>();
  templates = new Map<string, TemplateRecord>();
  addons = new Map<string, AddonRecord>();
  events: (EventInput & { id: number })[] = [];
  #seq = 0;
  readonly sourceStore = new MemorySourceStore();
  readonly learned = new MemoryLearnedStore();
  readonly pins = new MemoryPackPinStore();
  readonly library = new MemoryLibraryStore();
  readonly deviceStore = new MemoryDeviceStore((id) => this.addons.has(id));

  recordLibraryAdd(rec: LibraryAddRecord) {
    return this.library.recordLibraryAdd(rec);
  }
  touchLibraryAdd(accountId: string, hash: string, at: string) {
    return this.library.touchLibraryAdd(accountId, hash, at);
  }
  listLibraryAdds(accountId: string) {
    return this.library.listLibraryAdds(accountId);
  }
  forgetLibraryAdds(accountId: string, itemIds: string[]) {
    return this.library.forgetLibraryAdds(accountId, itemIds);
  }
  getCleanupSetting(accountId: string) {
    return this.library.getCleanupSetting(accountId);
  }
  setCleanupSetting(accountId: string, s: LibraryCleanupSetting) {
    return this.library.setCleanupSetting(accountId, s);
  }
  listCleanupAccounts() {
    return this.library.listCleanupAccounts();
  }

  recordDevice(s: DeviceSighting) {
    return this.deviceStore.recordDevice(s);
  }
  listDevices(addonId: string) {
    return this.deviceStore.listDevices(addonId);
  }
  deleteDevicesBefore(before: string) {
    return this.deviceStore.deleteDevicesBefore(before);
  }

  setPackPin(addonId: string, titleId: string, hash: string | null, at: string) {
    return this.pins.setPackPin(addonId, titleId, hash, at);
  }
  packPin(addonId: string, titleId: string, since: string) {
    return this.pins.packPin(addonId, titleId, since);
  }
  deletePackPinsBefore(before: string) {
    return this.pins.deletePackPinsBefore(before);
  }

  learnHashes(entries: LearnedEntry[], now: string, freshAfter: string) {
    return this.learned.learnHashes(entries, now, freshAfter);
  }
  markLearnedCached(p: DebridProviderId, hashes: string[], now: string, freshAfter: string) {
    return this.learned.markLearnedCached(p, hashes, now, freshAfter);
  }
  recordLearnedPlay(infoHash: string, now: string) {
    return this.learned.recordLearnedPlay(infoHash, now);
  }
  searchLearned(q: LearnedQuery) {
    return this.learned.searchLearned(q);
  }
  deleteLearnedBefore(before: string) {
    return this.learned.deleteLearnedBefore(before);
  }

  listSources() {
    return this.sourceStore.listSources();
  }
  getSource(id: string) {
    return this.sourceStore.getSource(id);
  }
  insertSource(rec: SourceRecord) {
    return this.sourceStore.insertSource(rec);
  }
  updateSource(rec: SourceRecord) {
    return this.sourceStore.updateSource(rec);
  }
  deleteSource(id: string) {
    return this.sourceStore.deleteSource(id);
  }
  setSourceLastTest(id: string, test: SourceLastTest) {
    return this.sourceStore.setSourceLastTest(id, test);
  }

  async listAccounts() {
    return [...this.accounts.values()].map((a) => ({
      ...a,
      addonCount: [...this.addons.values()].filter((d) => d.debridAccountId === a.id).length,
    }));
  }
  async getAccount(id: string) {
    return this.accounts.get(id) ?? null;
  }
  async insertAccount(rec: AccountRecord) {
    this.accounts.set(rec.id, { ...rec });
  }
  async updateAccount(rec: AccountRecord) {
    const cur = this.accounts.get(rec.id);
    if (!cur || this.#used(rec.id) > rec.maxAddons) return false;
    this.accounts.set(rec.id, { ...rec, provider: cur.provider, createdAt: cur.createdAt });
    return true;
  }
  async deleteAccount(id: string) {
    if (await this.countAddonsUsingAccount(id)) throw new Error("FOREIGN KEY constraint failed");
    this.library.deleteAccount(id);
    return this.accounts.delete(id);
  }
  async countAddonsUsingAccount(id: string) {
    return [...this.addons.values()].filter((d) => d.debridAccountId === id).length;
  }

  async listTemplates() {
    return [...this.templates.values()];
  }
  async getTemplate(id: string) {
    return this.templates.get(id) ?? null;
  }
  async insertTemplate(rec: TemplateRecord) {
    this.templates.set(rec.id, { ...rec });
  }
  async updateTemplate(rec: TemplateRecord) {
    const cur = this.templates.get(rec.id);
    if (!cur) return false;
    this.templates.set(rec.id, { ...rec, createdAt: cur.createdAt });
    return true;
  }
  async deleteTemplate(id: string) {
    return this.templates.delete(id);
  }

  async listAddons() {
    return [...this.addons.values()].map((a) => ({ ...a }));
  }
  async getAddon(id: string) {
    const a = this.addons.get(id);
    return a ? { ...a } : null;
  }
  async getAddonByToken(token: string) {
    const a = [...this.addons.values()].find((x) => x.token === token);
    if (!a) return null;
    // the same stamp as D1's SOURCES_STAMP_SQL
    const sources = [...this.sourceStore.sources.values()];
    const newest =
      sources
        .map((s) => s.updatedAt)
        .sort()
        .at(-1) ?? "";
    return { ...a, sourcesStamp: `${sources.length}|${newest}|${this.sourceStore.revision}` };
  }
  #hasRoom(accountId: string) {
    const acc = this.accounts.get(accountId);
    return !!acc && this.#used(accountId) < acc.maxAddons;
  }
  #used(accountId: string) {
    return [...this.addons.values()].filter((d) => d.debridAccountId === accountId).length;
  }
  /** emulates the PRIMARY KEY / UNIQUE (token) constraints */
  #assertUnique(rec: AddonRecord) {
    if ([...this.addons.values()].some((a) => a.id === rec.id || a.token === rec.token)) {
      throw new Error("UNIQUE constraint failed: addons");
    }
  }
  async insertAddon(rec: AddonRecord) {
    if (!this.#hasRoom(rec.debridAccountId)) return false;
    this.#assertUnique(rec);
    this.addons.set(rec.id, { ...rec });
    return true;
  }
  async insertAccountWithAddon(account: AccountRecord, addon: AddonRecord) {
    // validate everything before mutating, so a failure leaves neither row (like the D1 batch)
    if (this.accounts.has(account.id)) throw new Error("UNIQUE constraint failed: debrid_accounts");
    if (account.maxAddons < 1) throw new Error("CHECK constraint failed: max_addons");
    this.#assertUnique(addon);
    this.accounts.set(account.id, { ...account });
    this.addons.set(addon.id, { ...addon, debridAccountId: account.id });
  }
  async updateAddon(rec: AddonRecord) {
    const cur = this.addons.get(rec.id);
    if (!cur) return false;
    if (rec.debridAccountId !== cur.debridAccountId && !this.#hasRoom(rec.debridAccountId)) {
      return false;
    }
    this.addons.set(rec.id, { ...rec, createdAt: cur.createdAt, lastSeenAt: cur.lastSeenAt });
    return true;
  }
  async deleteAddon(id: string) {
    this.events = this.events.filter((e) => e.addonId !== id);
    this.pins.deleteAddonPins(id);
    this.deviceStore.deleteAddonDevices(id);
    return this.addons.delete(id);
  }
  async touchAddon(id: string, at: string) {
    const a = this.addons.get(id);
    if (a) a.lastSeenAt = at;
  }

  async insertEvent(ev: EventInput) {
    this.events.push({ ...ev, id: ++this.#seq });
  }
  async summaryStats(since: string, addonId?: string) {
    const out = new Map<string, AddonSummaryStats>();
    for (const e of this.events) {
      if (e.at < since || (addonId !== undefined && e.addonId !== addonId)) continue;
      const s = out.get(e.addonId) ?? { installs: 0, searches: 0, plays: 0, errors: 0 };
      if (e.kind === "manifest") s.installs++;
      if (e.kind === "search") s.searches++;
      if (e.kind === "play") s.plays++;
      if (e.kind === "error") s.errors++;
      out.set(e.addonId, s);
    }
    return out;
  }
  async countEvents(addonId: string, kind: EventKind, since: string) {
    return this.events.filter((e) => e.addonId === addonId && e.kind === kind && e.at >= since)
      .length;
  }
  async dailyStats(addonId: string, since: string) {
    const days = new Map<string, DailyStat>();
    for (const e of this.events) {
      if (e.addonId !== addonId || e.at < since) continue;
      const date = e.at.slice(0, 10);
      const d = days.get(date) ?? { date, searches: 0, plays: 0, errors: 0 };
      if (e.kind === "search") d.searches++;
      if (e.kind === "play") d.plays++;
      if (e.kind === "error") d.errors++;
      days.set(date, d);
    }
    return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  }
  #recent(addonId: string, kind: string, limit: number) {
    return this.events
      .filter((e) => e.addonId === addonId && e.kind === kind)
      .sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id)
      .slice(0, limit);
  }
  async recentPlays(addonId: string, limit: number): Promise<PlayEvent[]> {
    return this.#recent(addonId, "play", limit).map((e) => ({
      at: e.at,
      mediaType: e.mediaType === "series" ? "series" : "movie",
      imdbId: e.imdbId ?? null,
      title: e.title ?? null,
      season: e.season ?? null,
      episode: e.episode ?? null,
      release: e.detail ?? null,
    }));
  }
  async recentErrors(addonId: string, limit: number) {
    return this.#recent(addonId, "error", limit).map((e) => ({ at: e.at, detail: e.detail ?? "" }));
  }
  async deleteEventsBefore(before: string) {
    const kept = this.events.filter((e) => e.at >= before);
    const deleted = this.events.length - kept.length;
    this.events = kept;
    return deleted;
  }

  failed = new Map<string, FailedHashRecord>();
  /** number of failedHashes() calls (tests check the one-query-per-request budget) */
  failedLookups = 0;

  async recordFailedHash(rec: FailedHashRecord) {
    const cur = this.failed.get(rec.hash);
    if (cur && cur.until > rec.until) this.failed.set(rec.hash, { ...cur, at: rec.at });
    else this.failed.set(rec.hash, { ...rec });
  }
  async failedHashes(hashes: string[], now: string) {
    this.failedLookups += 1;
    return new Set(hashes.filter((h) => (this.failed.get(h)?.until ?? "") > now));
  }
  async deleteExpiredFailedHashes(now: string) {
    let deleted = 0;
    for (const [h, rec] of this.failed) {
      if (rec.until <= now) {
        this.failed.delete(h);
        deleted += 1;
      }
    }
    return deleted;
  }
}
