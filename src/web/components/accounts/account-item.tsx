import {
  debridInfo,
  isShareable,
  type AccountTestResult,
  type DebridAccount,
} from "@shared/api.ts";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  FlaskConicalIcon,
  BrushCleaningIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { ITEM_ROW, ITEM_ROW_ACTIONS, ITEM_ROW_FOOTER, ITEM_ROW_TITLE } from "@/components/item-row";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemTitle,
} from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import { isFull, usageLabel } from "@/lib/accounts";
import { useTestAccount } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useIsAdmin } from "@/lib/me";
import { ownerLabel, ROOT_ONLY_ACCOUNT, rootOnlyAccount } from "@/lib/users";
import { useMeIsRoot } from "@/lib/users-api";
import { PROVIDER_LABELS } from "@/lib/providers";
import { LibraryCleanupDialog } from "./library-cleanup-dialog.tsx";

interface AccountItemProps {
  account: DebridAccount;
  onEdit: (account: DebridAccount) => void;
  onDelete: (account: DebridAccount) => void;
}

function TestResult({ result }: { result: AccountTestResult }) {
  const Icon = result.ok ? CircleCheckIcon : CircleAlertIcon;
  return (
    <p
      className={`flex items-start gap-1.5 text-sm ${result.ok ? "" : "text-destructive"}`}
      role="status"
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        {result.ok ? "Working" : "Failed"}: {result.detail}
      </span>
    </p>
  );
}

export function AccountItem({ account, onEdit, onDelete }: AccountItemProps) {
  const test = useTestAccount();
  const [result, setResult] = useState<AccountTestResult | null>(null);
  const full = isFull(account);
  const [cleanup, setCleanup] = useState(false);
  // library clean-up is admin-only; admins also see whose account it is and who it's shared with
  const admin = useIsAdmin();
  const cleanable = admin && debridInfo(account.provider).capabilities.libraryCleanup;
  const owner = ownerLabel(account.owner);
  const sharedWith = account.grantedTo?.length ?? 0;
  // the root admin's own accounts: only the root edits, deletes or cleans them up
  const readOnly = rootOnlyAccount(account, useMeIsRoot());

  return (
    <Item variant="outline" className={ITEM_ROW}>
      <ItemTitle className={ITEM_ROW_TITLE}>{account.name}</ItemTitle>
      <ItemActions className={ITEM_ROW_ACTIONS}>
        {!readOnly && (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={test.isPending}
              onClick={() => test.mutate(account.id, { onSuccess: setResult })}
            >
              {test.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <FlaskConicalIcon data-icon="inline-start" aria-hidden />
              )}
              Test
            </Button>
            {cleanable && (
              <Button variant="outline" size="sm" onClick={() => setCleanup(true)}>
                <BrushCleaningIcon data-icon="inline-start" aria-hidden />
                Clean up
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => onEdit(account)}>
              <PencilIcon data-icon="inline-start" aria-hidden />
              Edit
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive"
              onClick={() => onDelete(account)}
            >
              <Trash2Icon data-icon="inline-start" aria-hidden />
              Delete
            </Button>
          </>
        )}
      </ItemActions>
      <ItemContent className="basis-full">
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="secondary">{PROVIDER_LABELS[account.provider]}</Badge>
          <Badge variant={full ? "outline" : "secondary"}>
            {usageLabel(account)}
            {full && isShareable(account.provider) && " · full"}
          </Badge>
          {admin && owner && <Badge variant="outline">Person: {owner}</Badge>}
          {readOnly && (
            <Badge variant="outline" title={ROOT_ONLY_ACCOUNT}>
              Owner's account
            </Badge>
          )}
          {admin && sharedWith > 0 && (
            <Badge variant="outline">
              Shared with {sharedWith} {sharedWith === 1 ? "person" : "people"}
            </Badge>
          )}
        </div>
        <ItemDescription>
          Key ••••{account.keyHint} ·{" "}
          <span title={formatDateTime(account.createdAt)}>
            added {formatDateTime(account.createdAt)}
          </span>
        </ItemDescription>
      </ItemContent>
      {result && (
        <ItemFooter className={ITEM_ROW_FOOTER}>
          <TestResult result={result} />
        </ItemFooter>
      )}
      {cleanable && (
        <LibraryCleanupDialog account={account} open={cleanup} onOpenChange={setCleanup} />
      )}
    </Item>
  );
}
