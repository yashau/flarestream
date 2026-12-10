import { Link, useRouterState } from "@tanstack/react-router";
import {
  KeyRoundIcon,
  LayersIcon,
  RadarIcon,
  ServerIcon,
  TvIcon,
  UsersIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { ROLE_LABELS, useMe } from "@/lib/me";
import { navItems, type NavItem } from "@/lib/nav";
import { UserMenu } from "./user-menu.tsx";

const ICONS: Record<NavItem["to"], LucideIcon> = {
  "/addons": TvIcon,
  "/templates": LayersIcon,
  "/accounts": KeyRoundIcon,
  "/users": UsersIcon,
  "/sources": RadarIcon,
  "/instance": ServerIcon,
};

export function AppSidebar() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { setOpenMobile } = useSidebar();
  const me = useMe();
  const close = () => setOpenMobile(false);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<Link to="/addons" onClick={close} />}>
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-orange-500 text-white">
                <ZapIcon className="size-4" aria-hidden />
              </div>
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate font-semibold">FlareStream</span>
                <span className="truncate text-xs text-muted-foreground">
                  {me ? ROLE_LABELS[me.role] : "Admin"}
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {navItems(me?.role).map((item) => {
                const Icon = ICONS[item.to];
                return (
                  <SidebarMenuItem key={item.to}>
                    <SidebarMenuButton
                      tooltip={item.label}
                      isActive={pathname === item.to || pathname.startsWith(`${item.to}/`)}
                      render={<Link to={item.to} onClick={close} />}
                    >
                      <Icon aria-hidden />
                      <span>{item.label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      {me && (
        <SidebarFooter>
          <UserMenu me={me} />
        </SidebarFooter>
      )}
      <SidebarRail />
    </Sidebar>
  );
}
