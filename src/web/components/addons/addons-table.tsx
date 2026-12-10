import type { Addon, DebridAccount } from "@shared/api.ts";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCount, formatDateTime, formatRelativeTime } from "@/lib/format";
import { CopyButton } from "../copy-button.tsx";
import { AddonActionsMenu } from "./addon-actions-menu.tsx";
import { AddonStatusBadge } from "./addon-status-badge.tsx";
import { DeleteAddonDialog } from "./delete-addon-dialog.tsx";

interface AddonsTableProps {
  addons: Addon[];
  accounts: DebridAccount[];
}

const STAT_COLUMNS = [
  ["installs", "Installs"],
  ["searches", "Searches"],
  ["plays", "Plays"],
  ["errors", "Errors"],
] as const;

export function AddonsTable({ addons, accounts }: AddonsTableProps) {
  const [deleting, setDeleting] = useState<Addon | null>(null);
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? "Unknown account";
  const now = new Date();

  return (
    <>
      <div className="rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Recipient</TableHead>
              <TableHead className="hidden md:table-cell">Account</TableHead>
              <TableHead className="hidden sm:table-cell">Status</TableHead>
              <TableHead className="hidden md:table-cell">Last seen</TableHead>
              {STAT_COLUMNS.map(([key, label]) => (
                <TableHead key={key} className="hidden text-right lg:table-cell">
                  {label}
                </TableHead>
              ))}
              <TableHead className="pr-4 text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {addons.map((addon) => (
              <TableRow key={addon.id} className={addon.enabled ? undefined : "opacity-60"}>
                <TableCell className="max-w-56 pl-4">
                  <Link
                    to="/addons/$addonId"
                    params={{ addonId: addon.id }}
                    className="block truncate font-medium hover:underline"
                  >
                    {addon.recipient}
                  </Link>
                  <div className="truncate text-xs text-muted-foreground">
                    {addon.name}
                    <span className="lg:hidden">
                      {" · "}
                      {formatCount(addon.stats.plays)} plays (30d)
                    </span>
                    <span className="md:hidden">
                      {" "}
                      · seen {formatRelativeTime(addon.lastSeenAt, now)}
                    </span>
                    {!addon.enabled && <span className="sm:hidden"> · disabled</span>}
                  </div>
                </TableCell>
                <TableCell className="hidden max-w-40 truncate md:table-cell">
                  {accountName(addon.debridAccountId)}
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  <AddonStatusBadge enabled={addon.enabled} />
                </TableCell>
                <TableCell
                  className="hidden text-muted-foreground md:table-cell"
                  title={addon.lastSeenAt ? formatDateTime(addon.lastSeenAt) : undefined}
                >
                  {formatRelativeTime(addon.lastSeenAt, now)}
                </TableCell>
                {STAT_COLUMNS.map(([key]) => (
                  <TableCell
                    key={key}
                    className={`hidden text-right tabular-nums lg:table-cell ${key === "errors" && addon.stats.errors > 0 ? "text-destructive" : ""}`}
                  >
                    {formatCount(addon.stats[key])}
                  </TableCell>
                ))}
                <TableCell className="pr-4">
                  <div className="flex items-center justify-end gap-1">
                    <CopyButton
                      value={addon.pageUrl}
                      label="Copy link"
                      className="hidden sm:inline-flex"
                    />
                    <CopyButton
                      value={addon.pageUrl}
                      label={`Copy install link for ${addon.recipient}`}
                      iconOnly
                      className="sm:hidden"
                    />
                    <AddonActionsMenu addon={addon} onDelete={setDeleting} />
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">Stats cover the last 30 days.</p>
      <DeleteAddonDialog
        addon={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      />
    </>
  );
}
