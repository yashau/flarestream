import { userLabel, type User } from "@shared/api.ts";
import { PencilIcon, Trash2Icon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ROLE_LABELS } from "@/lib/me";
import { editableUserFields, isRoot, userStatus } from "@/lib/users";

interface UsersTableProps {
  users: User[];
  meId: string | undefined;
  onEdit: (user: User) => void;
  onDelete: (user: User) => void;
}

const COUNTS = [
  ["addons", "Addons"],
  ["templates", "Templates"],
  ["accounts", "Accounts"],
] as const;

export function UsersTable({ users, meId, onEdit, onDelete }: UsersTableProps) {
  return (
    <div className="rounded-xl border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Person</TableHead>
            <TableHead>Role</TableHead>
            <TableHead className="hidden sm:table-cell">Status</TableHead>
            {COUNTS.map(([key, label]) => (
              <TableHead key={key} className="hidden text-right md:table-cell">
                {label}
              </TableHead>
            ))}
            <TableHead className="pr-4 text-right">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {users.map((u) => {
            const can = editableUserFields(u, meId);
            const status = userStatus(u);
            return (
              <TableRow key={u.id} className={u.disabled ? "opacity-60" : undefined}>
                <TableCell className="max-w-64 pl-4">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate font-medium">{userLabel(u)}</span>
                    {u.id === meId && <Badge variant="outline">You</Badge>}
                    {isRoot(u) && (
                      <Badge variant="secondary" title="The first admin; can't be removed">
                        Owner
                      </Badge>
                    )}
                  </div>
                  {u.email && u.nickname.trim() && (
                    <div className="truncate text-xs text-muted-foreground">{u.email}</div>
                  )}
                </TableCell>
                <TableCell>{ROLE_LABELS[u.role]}</TableCell>
                <TableCell className="hidden sm:table-cell">
                  <Badge variant={status === "Active" ? "secondary" : "outline"}>{status}</Badge>
                </TableCell>
                {COUNTS.map(([key]) => (
                  <TableCell key={key} className="hidden text-right tabular-nums md:table-cell">
                    {u.counts[key]}
                  </TableCell>
                ))}
                <TableCell className="pr-4">
                  <div className="flex items-center justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Edit ${userLabel(u)}`}
                      title="Edit"
                      onClick={() => onEdit(u)}
                    >
                      <PencilIcon aria-hidden />
                    </Button>
                    {can.delete && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-destructive"
                        aria-label={`Remove ${userLabel(u)}`}
                        title="Remove"
                        onClick={() => onDelete(u)}
                      >
                        <Trash2Icon aria-hidden />
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
