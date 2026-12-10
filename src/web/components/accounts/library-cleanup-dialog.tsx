import type { DebridAccount } from "@shared/api.ts";
import {
  CLEANUP_DAYS_MAX,
  CLEANUP_MODES,
  type CleanupMode,
  type CleanupSetting,
} from "@shared/library-cleanup.ts";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DialogBody, SCROLLING_DIALOG_CONTENT } from "@/components/dialog-body";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { errorMessage } from "@/lib/api-client";
import {
  CLEANUP_MODE_LABELS,
  cleanupPreviewQuery,
  cleanupSettingsQuery,
  useRunCleanup,
  useSaveCleanupSettings,
} from "@/lib/cleanup-api";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { NumberInput } from "../number-input.tsx";
import { SwitchRow } from "../switch-row.tsx";

function AutoCleanup({ accountId, setting }: { accountId: string; setting: CleanupSetting }) {
  const id = useId();
  const save = useSaveCleanupSettings(accountId);
  const [days, setDays] = useState(setting.days);
  const daysOk = Number.isInteger(days) && days >= 1 && days <= CLEANUP_DAYS_MAX;
  return (
    <FieldGroup>
      <SwitchRow
        id={`${id}-auto`}
        title="Remove unwatched automatically"
        description="Once a day, removes torrents FlareStream added by playback that nobody played for the number of days below. Torrents you added yourself are never touched."
        checked={setting.enabled}
        disabled={save.isPending || !daysOk}
        onCheckedChange={(enabled) => save.mutate({ enabled, days })}
      />
      <Field data-invalid={!daysOk}>
        <FieldLabel htmlFor={`${id}-days`}>Days without a play</FieldLabel>
        <div className="flex items-center gap-2">
          <NumberInput
            id={`${id}-days`}
            value={days}
            suffix="days"
            onValueChange={(v) => setDays(v ?? setting.days)}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={save.isPending || !daysOk || days === setting.days}
            onClick={() => save.mutate({ enabled: setting.enabled, days })}
          >
            Save
          </Button>
        </div>
        <FieldDescription>1 to {CLEANUP_DAYS_MAX} days (default 14).</FieldDescription>
      </Field>
    </FieldGroup>
  );
}

function ManualCleanup({ accountId }: { accountId: string }) {
  const [mode, setMode] = useState<CleanupMode>("unwatched");
  const [confirming, setConfirming] = useState(false);
  const preview = useQuery(cleanupPreviewQuery(accountId, mode));
  const run = useRunCleanup(accountId);
  const entries = preview.data?.entries ?? [];

  return (
    <div className="flex flex-col gap-3">
      <ToggleGroup
        variant="outline"
        size="sm"
        spacing={0}
        value={[mode]}
        onValueChange={(next: string[]) => {
          const picked = CLEANUP_MODES.find((m) => m === next[0]);
          if (picked) setMode(picked);
        }}
      >
        {CLEANUP_MODES.map((m) => (
          <ToggleGroupItem key={m} value={m}>
            {CLEANUP_MODE_LABELS[m].title}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <p className="text-muted-foreground text-sm">{CLEANUP_MODE_LABELS[mode].description}</p>
      {preview.isPending ? (
        <Spinner />
      ) : preview.isError ? (
        <p className="text-destructive text-sm" role="alert">
          {errorMessage(preview.error)}
        </p>
      ) : entries.length === 0 ? (
        <p className="text-sm">Nothing to remove.</p>
      ) : (
        <ul className="max-h-56 overflow-y-auto text-sm" aria-label="Would be removed">
          {entries.map((e) => (
            <li key={e.itemId} className="border-b py-1.5 last:border-b-0">
              <span className="break-all">{e.name || e.title}</span>
              <span className="text-muted-foreground block text-xs">
                added {formatDateTime(e.addedAt)} · last played {formatDateTime(e.playedAt)}
                {e.finished ? "" : " · still downloading"}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button
          variant="destructive"
          size="sm"
          disabled={entries.length === 0 || run.isPending}
          onClick={() => setConfirming(true)}
        >
          {run.isPending && <Spinner data-icon="inline-start" />}
          Remove {entries.length || ""} from the account
        </Button>
      </div>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {entries.length} torrent(s)?</AlertDialogTitle>
            <AlertDialogDescription>
              They are deleted from the debrid account, as listed. This can't be undone; a later
              play adds a torrent again when it is still cached.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                run.mutate({ mode, itemIds: entries.map((e) => e.itemId) });
                setConfirming(false);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

interface LibraryCleanupDialogProps {
  account: DebridAccount;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Library clean-up of one account: the opt-in automatic removal and manual removal. */
export function LibraryCleanupDialog({ account, open, onOpenChange }: LibraryCleanupDialogProps) {
  const settings = useQuery({ ...cleanupSettingsQuery(account.id), enabled: open });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(SCROLLING_DIALOG_CONTENT, "sm:max-w-xl")}>
        <DialogHeader>
          <DialogTitle>Library clean-up · {account.name}</DialogTitle>
          <DialogDescription>
            Only torrents FlareStream added to this account by playback are listed or removed.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          {settings.data ? (
            <AutoCleanup accountId={account.id} setting={settings.data} />
          ) : settings.isError ? (
            <p className="text-destructive text-sm" role="alert">
              {errorMessage(settings.error)}
            </p>
          ) : (
            <Spinner />
          )}
          {open && <ManualCleanup accountId={account.id} />}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
