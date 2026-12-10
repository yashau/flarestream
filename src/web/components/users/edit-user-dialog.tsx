import { updateUserSchema, userLabel, type DebridAccount, type User } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { CircleAlertIcon } from "lucide-react";
import { useId, useState } from "react";
import { z } from "zod";
import { DIALOG_FORM, DialogBody, SCROLLING_DIALOG_CONTENT } from "@/components/dialog-body";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { accountsQuery } from "@/lib/api";
import { useAppForm, visibleErrors } from "@/lib/form";
import { useMe } from "@/lib/me";
import {
  editableUserFields,
  editUserValues,
  grantableAccounts,
  grantLabel,
  isRoot,
  ROOT_ONLY_ACCOUNT,
  ROOT_USES_EVERY_ACCOUNT,
  rootOnlyAccount,
  toggleGrant,
  toUpdateUserInput,
  userRefusal,
} from "@/lib/users";
import { useUpdateUser } from "@/lib/users-api";
import { cn } from "@/lib/utils";
import { QueryError } from "../query-error.tsx";
import { SwitchRow } from "../switch-row.tsx";
import { RoleSelect, ROLE_HELP } from "./role-select.tsx";

const formSchema = z.object({
  nickname: updateUserSchema.shape.nickname.unwrap(),
  role: updateUserSchema.shape.role.unwrap(),
  disabled: z.boolean(),
  grants: z.array(z.string()),
});

/** "Debrid accounts this person may use": the admins' accounts, as checkboxes. */
function GrantList({
  id,
  accounts,
  value,
  onChange,
  meIsRoot,
}: {
  id: string;
  accounts: DebridAccount[];
  value: string[];
  onChange: (grants: string[]) => void;
  meIsRoot: boolean;
}) {
  if (accounts.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No admin accounts to share yet. Add one on the Debrid accounts page.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2" role="group" aria-labelledby={`${id}-legend`}>
      {accounts.map((a) => {
        // the root's own accounts: only the root shares them
        const locked = rootOnlyAccount(a, meIsRoot);
        return (
          <FieldLabel
            key={a.id}
            htmlFor={`${id}-${a.id}`}
            title={locked ? ROOT_ONLY_ACCOUNT : undefined}
          >
            <Field orientation="horizontal" data-disabled={locked}>
              <Checkbox
                id={`${id}-${a.id}`}
                checked={value.includes(a.id)}
                disabled={locked}
                onCheckedChange={(on) => onChange(toggleGrant(value, a.id, on))}
              />
              <FieldContent className="min-w-0">
                <FieldTitle className="w-full break-words">{a.name}</FieldTitle>
                <FieldDescription>
                  {grantLabel(a)}
                  {locked && ` · ${ROOT_ONLY_ACCOUNT}`}
                </FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
        );
      })}
    </div>
  );
}

function EditUserForm({ user, users, onDone }: { user: User; users: User[]; onDone: () => void }) {
  const id = useId();
  const me = useMe();
  const can = editableUserFields(user, me?.id);
  const accounts = useQuery(accountsQuery);
  const update = useUpdateUser(user.id);
  const form = useAppForm({
    defaultValues: editUserValues(user),
    validators: { onChange: formSchema },
    onSubmit: async ({ value }) => {
      const patch = toUpdateUserInput(user, value);
      if (Object.keys(patch).length > 0) await update.mutateAsync(patch);
      onDone();
    },
  });
  const grantable = grantableAccounts(accounts.data ?? [], users, user.id);
  const meIsRoot = users.find((u) => u.id === me?.id)?.root === true;

  return (
    <form
      className={DIALOG_FORM}
      noValidate
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit().catch(() => undefined);
      }}
    >
      <DialogBody>
        <FieldGroup>
          <form.Field name="nickname">
            {(field) => {
              const errors = visibleErrors(field.state.meta);
              return (
                <Field data-invalid={errors.length > 0} data-disabled={!can.nickname}>
                  <FieldLabel htmlFor={`${id}-nickname`}>Nickname</FieldLabel>
                  <Input
                    id={`${id}-nickname`}
                    placeholder={user.email ?? "e.g. Alice"}
                    disabled={!can.nickname}
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    aria-invalid={errors.length > 0}
                  />
                  {!can.nickname && (
                    <FieldDescription>Only the owner can change their nickname.</FieldDescription>
                  )}
                  <FieldError errors={errors} />
                </Field>
              );
            }}
          </form.Field>
          <form.Field name="role">
            {(field) => (
              <Field data-disabled={!can.role}>
                <FieldLabel htmlFor={`${id}-role`}>Role</FieldLabel>
                <RoleSelect
                  id={`${id}-role`}
                  value={field.state.value}
                  onChange={field.handleChange}
                  disabled={!can.role}
                  aria-describedby={`${id}-role-desc`}
                />
                <FieldDescription id={`${id}-role-desc`}>
                  {can.role ? ROLE_HELP[field.state.value] : "You can't change this person's role."}
                </FieldDescription>
              </Field>
            )}
          </form.Field>
          {can.disabled && (
            <form.Field name="disabled">
              {(field) => (
                <SwitchRow
                  id={`${id}-disabled`}
                  title="Disabled"
                  description="They can't sign in, and their addons stop streaming until you turn this off."
                  checked={field.state.value}
                  onCheckedChange={(on) => field.handleChange(on)}
                />
              )}
            </form.Field>
          )}
          {isRoot(user) ? (
            <p className="text-sm text-muted-foreground">{ROOT_USES_EVERY_ACCOUNT}</p>
          ) : (
            <form.Field name="grants">
              {(field) => (
                <FieldSet>
                  <FieldLegend variant="label" id={`${id}-grants-legend`}>
                    Debrid accounts this person may use
                  </FieldLegend>
                  <FieldDescription>
                    Their addons can stream through these admin accounts. They never see the keys.
                    Taking one away stops their addons on it until they move to another account.
                  </FieldDescription>
                  {accounts.isPending ? (
                    <Skeleton className="h-16" />
                  ) : accounts.isError ? (
                    <QueryError error={accounts.error} onRetry={() => void accounts.refetch()} />
                  ) : (
                    <GrantList
                      id={`${id}-grants`}
                      accounts={grantable}
                      value={field.state.value}
                      onChange={field.handleChange}
                      meIsRoot={meIsRoot}
                    />
                  )}
                </FieldSet>
              )}
            </form.Field>
          )}
          {update.isError && (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden />
              <AlertTitle>Couldn't save</AlertTitle>
              <AlertDescription>{userRefusal(update.error)}</AlertDescription>
            </Alert>
          )}
        </FieldGroup>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.Subscribe selector={(s) => s.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Spinner data-icon="inline-start" />}
              Save
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
}

interface EditUserDialogProps {
  user: User | null;
  /** everyone (for which accounts are admins') */
  users: User[];
  onOpenChange: (open: boolean) => void;
}

export function EditUserDialog({ user, users, onOpenChange }: EditUserDialogProps) {
  // keep the last user rendered while the close animation runs
  const [shown, setShown] = useState(user);
  if (user !== null && user !== shown) setShown(user);
  return (
    <Dialog open={user !== null} onOpenChange={onOpenChange}>
      <DialogContent className={cn(SCROLLING_DIALOG_CONTENT, "sm:max-w-lg")}>
        <DialogHeader>
          <DialogTitle>Edit {shown ? userLabel(shown) : ""}</DialogTitle>
          <DialogDescription>{shown?.email ?? "Not claimed yet"}</DialogDescription>
        </DialogHeader>
        {user && (
          <EditUserForm
            key={user.id}
            user={user}
            users={users}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
