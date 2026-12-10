/**
 * In-memory Repo for tests (same semantics as D1Repo, incl. the FK on debrid accounts).
 */
import type { AddonSummaryStats, DailyStat, PlayEvent } from "@shared/api.ts";
import type { AccountRecord, AddonRecord, EventInput, Repo, TemplateRecord } from "./repo.ts";

export class MemoryRepo implements Repo {
  accounts = new Map<string, AccountRecord>();
  templates = new Map<string, TemplateRecord>();
  addons = new Map<string, AddonRecord>();
  events: (EventInput & { id: number })[] = [];
  #seq = 0;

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
  async deleteAccount(id: string) {
    if (await this.countAddonsUsingAccount(id)) throw new Error("FOREIGN KEY constraint failed");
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
    return a ? { ...a } : null;
  }
  async insertAddon(rec: AddonRecord) {
    this.addons.set(rec.id, { ...rec });
  }
  async updateAddon(rec: AddonRecord) {
    const cur = this.addons.get(rec.id);
    if (!cur) return false;
    this.addons.set(rec.id, { ...rec, createdAt: cur.createdAt, lastSeenAt: cur.lastSeenAt });
    return true;
  }
  async deleteAddon(id: string) {
    this.events = this.events.filter((e) => e.addonId !== id);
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
}
