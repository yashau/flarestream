import type { Addon } from "@shared/api.ts";
import { useNavigate } from "@tanstack/react-router";
import {
  ExternalLinkIcon,
  FileJsonIcon,
  LinkIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  Trash2Icon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { copyText } from "@/hooks/use-copy";
import { useToggleAddon } from "@/lib/api";

interface AddonActionsMenuProps {
  addon: Addon;
  onDelete: (addon: Addon) => void;
}

export function AddonActionsMenu({ addon, onDelete }: AddonActionsMenuProps) {
  const navigate = useNavigate();
  const toggle = useToggleAddon();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`More actions for ${addon.recipient}`}
          />
        }
      >
        <MoreHorizontalIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem onClick={() => void copyText(addon.pageUrl, "Install link copied")}>
          <LinkIcon aria-hidden /> Copy install link
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void copyText(addon.manifestUrl, "Manifest URL copied")}>
          <FileJsonIcon aria-hidden /> Copy manifest URL
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => window.open(addon.pageUrl, "_blank", "noopener")}>
          <ExternalLinkIcon aria-hidden /> Open install page
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() =>
            void navigate({
              to: "/addons/$addonId",
              params: { addonId: addon.id },
              search: { tab: "filters" },
            })
          }
        >
          <PencilIcon aria-hidden /> Edit filters
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={toggle.isPending}
          onClick={() => toggle.mutate({ id: addon.id, enabled: !addon.enabled })}
        >
          {addon.enabled ? <PauseIcon aria-hidden /> : <PlayIcon aria-hidden />}
          {addon.enabled ? "Disable" : "Enable"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => onDelete(addon)}>
          <Trash2Icon aria-hidden /> Delete…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
