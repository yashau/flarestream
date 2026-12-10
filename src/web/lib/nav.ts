/** Sidebar navigation and which pages are for admins only. Pure. */
import type { UserRole } from "@shared/api.ts";

export interface NavItem {
  to: "/addons" | "/templates" | "/accounts" | "/users" | "/sources" | "/instance";
  label: string;
  /** hidden from users; the page shows an "admins only" notice if visited directly */
  adminOnly: boolean;
}

export const NAV: readonly NavItem[] = [
  { to: "/addons", label: "Addons", adminOnly: false },
  { to: "/templates", label: "Templates", adminOnly: false },
  { to: "/accounts", label: "Debrid accounts", adminOnly: false },
  { to: "/users", label: "Users", adminOnly: true },
  { to: "/sources", label: "Sources", adminOnly: true },
  { to: "/instance", label: "Instance", adminOnly: true },
];

/** The sidebar entries a role sees, in order. */
export function navItems(role: UserRole | undefined): NavItem[] {
  return NAV.filter((item) => role === "admin" || !item.adminOnly);
}

/** Whether a path is (under) an admin-only page. */
export function isAdminOnlyPath(pathname: string): boolean {
  return NAV.some((i) => i.adminOnly && (pathname === i.to || pathname.startsWith(`${i.to}/`)));
}
