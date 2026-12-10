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
import { ADDON_LABELS, addonColumns, type AddonColumn } from "@/lib/addon-labels";
import { formatCount, formatDateTime, formatRelativeTime } from "@/lib/format";
import { ownerLabel } from "@/lib/users";
import { cn } from "@/lib/utils";
import { CopyButton } from "../copy-button.tsx";
import { AddonActionsMenu } from "./addon-actions-menu.tsx";
import { AddonStatusBadge } from "./addon-status-badge.tsx";
import { DeleteAddonDialog } from "./delete-addon-dialog.tsx";

interface AddonsTableProps {
  addons: Addon[];
  /** for account names: the caller's accounts plus any shared with them */
  accounts: Pick<DebridAccount, "id" | "name">[];
  /** admins: a Person column (each addon's owner) */
  showPerson?: boolean;
}

const STAT_COLUMNS = [
  ["installs", "Installs"],
  ["searches", "Searches"],
  ["plays", "Plays"],
  ["errors", "Errors"],
] as const;

const HEAD_CLASS: Record<AddonColumn, string> = {
  recipient: "pl-4",
  person: "hidden md:table-cell",
  account: "hidden md:table-cell",
  status: "hidden sm:table-cell",
  lastSeen: "hidden md:table-cell",
};

export function AddonsTable({ addons, accounts, showPerson = false }: AddonsTableProps) {
  const [deleting, setDeleting] = useState<Addon | null>(null);
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? "Unknown account";
  const now = new Date();

  return (
    <>
      {/* phones and tablets: one card per person; the table needs a wide screen */}
      <ul className="grid gap-3 sm:grid-cols-2 lg:hidden">
        {addons.map((addon) => (
          <li
            key={addon.id}
            className={cn(
              "relative flex flex-col gap-3 rounded-xl border p-4",
              !addon.enabled && "opacity-70",
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link
                  to="/addons/$addonId"
                  params={{ addonId: addon.id }}
                  className="font-medium break-words after:absolute after:inset-0 after:rounded-xl"
                >
                  {addon.recipient}
                </Link>
                <p className="text-sm break-words text-muted-foreground">
                  {showPerson && addon.owner && `${ownerLabel(addon.owner)} · `}
                  {addon.name} · {accountName(addon.debridAccountId)}
                </p>
              </div>
              <AddonStatusBadge enabled={addon.enabled} accountUsable={addon.accountUsable} />
            </div>
            <dl className="grid grid-cols-4 gap-2 text-center">
              {STAT_COLUMNS.map(([key, label]) => (
                <div key={key} className="rounded-lg bg-muted/50 px-1 py-2">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd
                    className={cn(
                      "font-medium tabular-nums",
                      key === "errors" && addon.stats.errors > 0 && "text-destructive",
                    )}
                  >
                    {formatCount(addon.stats[key])}
                  </dd>
                </div>
              ))}
            </dl>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {addon.lastSeenAt
                  ? `Seen ${formatRelativeTime(addon.lastSeenAt, now)}`
                  : "Not used yet"}
              </span>
              {/* above the card-wide link */}
              <div className="relative z-10 flex items-center gap-1">
                <CopyButton value={addon.pageUrl} label="Copy link" />
                <AddonActionsMenu addon={addon} onDelete={setDeleting} />
              </div>
            </div>
          </li>
        ))}
      </ul>
      <div className="hidden rounded-xl border lg:block">
        <Table>
          <TableHeader>
            <TableRow>
              {addonColumns(showPerson).map((col) => (
                <TableHead key={col} className={HEAD_CLASS[col]}>
                  {ADDON_LABELS[col]}
                </TableHead>
              ))}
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
                  </div>
                </TableCell>
                {showPerson && (
                  <TableCell className="hidden max-w-40 truncate md:table-cell">
                    {ownerLabel(addon.owner)}
                  </TableCell>
                )}
                <TableCell className="hidden max-w-40 truncate md:table-cell">
                  {accountName(addon.debridAccountId)}
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  <AddonStatusBadge enabled={addon.enabled} accountUsable={addon.accountUsable} />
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
                    {/* icon only: with the Person column the table needs the room */}
                    <CopyButton
                      value={addon.pageUrl}
                      label={showPerson ? "Copy install link" : "Copy link"}
                      iconOnly={showPerson}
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
