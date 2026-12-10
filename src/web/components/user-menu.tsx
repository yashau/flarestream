import type { Me } from "@shared/api.ts";
import { ChevronsUpDownIcon, LogOutIcon, UserPenIcon } from "lucide-react";
import { useState } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { meLabel, ROLE_LABELS, SIGN_OUT_URL } from "@/lib/me";
import { ProfileDialog } from "./profile-dialog.tsx";

function initial(label: string): string {
  return label.trim().charAt(0).toUpperCase() || "?";
}

/** Sidebar footer: who you are (nickname, else email) and your role; profile and sign-out. */
export function UserMenu({ me }: { me: Me }) {
  const [profile, setProfile] = useState(false);
  const label = meLabel(me);
  const role = ROLE_LABELS[me.role];
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<SidebarMenuButton size="lg" tooltip={`${label} · ${role}`} />}
          >
            <Avatar size="sm">
              <AvatarFallback>{initial(label)}</AvatarFallback>
            </Avatar>
            <span className="grid flex-1 text-left leading-tight">
              <span className="truncate font-medium">{label}</span>
              <span className="truncate text-xs text-muted-foreground">{role}</span>
            </span>
            <ChevronsUpDownIcon className="ml-auto size-4" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="flex flex-col gap-0.5">
                <span className="truncate font-medium text-foreground">{label}</span>
                {me.email && me.email !== label && (
                  <span className="truncate font-normal">{me.email}</span>
                )}
                <span className="font-normal">{role}</span>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setProfile(true)}>
              <UserPenIcon aria-hidden /> Profile
            </DropdownMenuItem>
            <DropdownMenuItem render={<a href={SIGN_OUT_URL} />}>
              <LogOutIcon aria-hidden /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ProfileDialog me={me} open={profile} onOpenChange={setProfile} />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
