/** Repository records -> shared API response types. */
import type { Addon, AddonSummaryStats, DebridAccount, OwnerRef, Template } from "@shared/api.ts";
import {
  EMPTY_SUMMARY,
  type AccountRecord,
  type AddonRecord,
  type TemplateRecord,
} from "../db/repo.ts";
import { isRootOwned } from "./root-accounts.ts";
import { addonUrls } from "./urls.ts";

export function accountDto(
  a: AccountRecord,
  addonCount: number,
  extra: { owner?: OwnerRef; grantedTo?: string[] } = {},
): DebridAccount {
  return {
    id: a.id,
    name: a.name,
    provider: a.provider,
    keyHint: a.keyHint,
    createdAt: a.createdAt,
    addonCount,
    maxAddons: a.maxAddons,
    ownerUserId: a.ownerUserId,
    ...(extra.owner ? { owner: extra.owner } : {}),
    grantedTo: extra.grantedTo ?? [],
    rootOwned: isRootOwned(a),
  };
}

export function templateDto(t: TemplateRecord, owner?: OwnerRef): Template {
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    filters: t.filters,
    builtin: false,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    ownerUserId: t.ownerUserId,
    ...(owner ? { owner } : {}),
    isDefault: t.isDefault,
  };
}

export function addonDto(
  a: AddonRecord,
  origin: string,
  stats?: AddonSummaryStats,
  extra: { owner?: OwnerRef; accountUsable?: boolean } = {},
): Addon {
  return {
    id: a.id,
    name: a.name,
    recipient: a.recipient,
    note: a.note,
    enabled: a.enabled,
    debridAccountId: a.debridAccountId,
    templateId: a.templateId,
    filters: a.filters,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    lastSeenAt: a.lastSeenAt,
    ...addonUrls(origin, a.token),
    stats: { ...(stats ?? EMPTY_SUMMARY) },
    ownerUserId: a.ownerUserId,
    ...(extra.owner ? { owner: extra.owner } : {}),
    ...(extra.accountUsable !== undefined ? { accountUsable: extra.accountUsable } : {}),
  };
}
