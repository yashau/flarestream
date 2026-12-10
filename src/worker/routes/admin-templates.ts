/**
 * Admin API: filter templates. Builtin presets are listed for everyone; stored templates are
 * per user (admins see and change every user's, `?owner=` filters). Admins mark the template
 * new users start with (isDefault).
 */
import { Hono } from "hono";
import { templateInputSchema, type Template } from "@shared/api.ts";
import { isAdmin, ownerFilter, ownerForCreate } from "../auth/users.ts";
import type { Repo, TemplateRecord } from "../db/repo.ts";
import { newId } from "../lib/crypto.ts";
import type { HonoEnv } from "../lib/env.ts";
import { apiError, isoNow, parseBody, type C, type ServerCtx } from "./context.ts";
import { templateDto } from "./dto.ts";
import { loadOwnership, ownerRef, visibleTemplate } from "./ownership.ts";

/**
 * The template a new user gets a copy of: an admin's template marked default, else the oldest
 * template an admin owns; null when there is none.
 */
export async function defaultTemplate(repo: Repo): Promise<TemplateRecord | null> {
  const [templates, users] = await Promise.all([repo.listTemplates(), repo.listUsers()]);
  const admins = new Set(users.filter((u) => u.role === "admin").map((u) => u.id));
  const ofAdmins = templates.filter((t) => admins.has(t.ownerUserId));
  return ofAdmins.find((t) => t.isDefault) ?? ofAdmins[0] ?? null;
}

/** Gives `userId` a copy of the default template; returns the copy (null: none to copy). */
export async function copyDefaultTemplate(
  repo: Repo,
  userId: string,
  now: string,
): Promise<TemplateRecord | null> {
  const src = await defaultTemplate(repo);
  if (!src) return null;
  const copy: TemplateRecord = {
    ...src,
    id: newId(),
    ownerUserId: userId,
    isDefault: false,
    createdAt: now,
    updatedAt: now,
  };
  await repo.insertTemplate(copy);
  return copy;
}

export function templateRoutes(sc: ServerCtx) {
  const r = new Hono<HonoEnv>();
  const isBuiltin = (id: string) =>
    id.startsWith("preset:") || sc.deps.builtinTemplates.some((t) => t.id === id);

  /** applies `isDefault` from a body; an error message, or null when fine */
  async function applyDefault(
    c: C,
    repo: Repo,
    rec: TemplateRecord,
    isDefault: boolean | undefined,
  ): Promise<{ status: 400 | 403; error: string } | null> {
    if (isDefault === undefined || (isDefault === false && !rec.isDefault)) return null;
    if (!isAdmin(c)) return { status: 403, error: "only admins choose the default template" };
    if (isDefault) {
      const owner = await repo.getUser(rec.ownerUserId);
      if (owner?.role !== "admin") {
        return { status: 400, error: "the default template must belong to an admin" };
      }
    }
    await repo.setDefaultTemplate(isDefault ? rec.id : null);
    rec.isDefault = isDefault;
    return null;
  }

  r.get("/", async (c) => {
    const filter = ownerFilter(c);
    if (!filter.ok) return apiError(c, 403, "you can only list your own templates");
    const repo = sc.repo(c.env);
    const [own, o] = await Promise.all([repo.listTemplates(), loadOwnership(repo)]);
    const list: Template[] = [
      ...sc.deps.builtinTemplates.map((t) => ({
        ...t,
        builtin: true,
        ownerUserId: null,
        owner: null,
        isDefault: false,
      })),
      ...own
        .filter((t) => !filter.owner || t.ownerUserId === filter.owner)
        .map((t) => templateDto(t, ownerRef(o, t.ownerUserId))),
    ];
    return c.json(list);
  });

  r.post("/", async (c) => {
    const body = await parseBody(c, templateInputSchema);
    if (!body.ok) return body.res;
    const repo = sc.repo(c.env);
    const { name, description, filters, isDefault } = body.data;
    if (isDefault && !isAdmin(c)) {
      return apiError(c, 403, "only admins choose the default template");
    }
    const owner = await ownerForCreate(c, repo, body.data.ownerUserId);
    if (!owner.ok) return apiError(c, owner.status, owner.error);
    if (isDefault && (await repo.getUser(owner.ownerUserId))?.role !== "admin") {
      return apiError(c, 400, "the default template must belong to an admin");
    }
    const now = isoNow(sc);
    const rec: TemplateRecord = {
      id: newId(),
      name,
      description,
      filters,
      createdAt: now,
      updatedAt: now,
      ownerUserId: owner.ownerUserId,
      isDefault: false,
    };
    await repo.insertTemplate(rec);
    const refused = await applyDefault(c, repo, rec, isDefault);
    if (refused) return apiError(c, refused.status, refused.error);
    const o = await loadOwnership(repo);
    return c.json(templateDto(rec, ownerRef(o, rec.ownerUserId)), 201);
  });

  r.put("/:id", async (c) => {
    const id = c.req.param("id");
    if (isBuiltin(id)) return apiError(c, 403, "built-in templates cannot be changed");
    const body = await parseBody(c, templateInputSchema);
    if (!body.ok) return body.res;
    const repo = sc.repo(c.env);
    const cur = await visibleTemplate(c, repo, id);
    if (!cur) return apiError(c, 404, "template not found");
    const { name, description, filters, isDefault } = body.data;
    const rec: TemplateRecord = { ...cur, name, description, filters, updatedAt: isoNow(sc) };
    const refused = await applyDefault(c, repo, rec, isDefault);
    if (refused) return apiError(c, refused.status, refused.error);
    await repo.updateTemplate(rec);
    const o = await loadOwnership(repo);
    return c.json(templateDto(rec, ownerRef(o, rec.ownerUserId)));
  });

  r.delete("/:id", async (c) => {
    const id = c.req.param("id");
    if (isBuiltin(id)) return apiError(c, 403, "built-in templates cannot be deleted");
    const repo = sc.repo(c.env);
    if (!(await visibleTemplate(c, repo, id))) return apiError(c, 404, "template not found");
    await repo.deleteTemplate(id);
    return c.json({ ok: true as const });
  });

  return r;
}
