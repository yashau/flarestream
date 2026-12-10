import { createUserSchema, userLabel, type User, type UserRole } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";
import { useId, useState } from "react";
import { z } from "zod";
import { DIALOG_FORM, DialogBody, SCROLLING_DIALOG_CONTENT } from "@/components/dialog-body";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { accessSyncOutcome, accessSyncQuery, canSignInNote } from "@/lib/access-sync";
import { errorMessage } from "@/lib/api-client";
import { useAppForm, visibleErrors } from "@/lib/form";
import { inviteText } from "@/lib/users";
import { useCreateUser } from "@/lib/users-api";
import { cn } from "@/lib/utils";
import { CopyButton } from "../copy-button.tsx";
import { RoleSelect, ROLE_HELP } from "./role-select.tsx";

const formSchema = z.object({
  email: createUserSchema.shape.email,
  nickname: createUserSchema.shape.nickname.unwrap(),
  role: createUserSchema.shape.role.unwrap(),
});

function CreateUserForm({
  onCreated,
  onCancel,
}: {
  onCreated: (u: User) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const create = useCreateUser();
  const form = useAppForm({
    defaultValues: { email: "", nickname: "", role: "user" as UserRole },
    validators: { onChange: formSchema },
    onSubmit: async ({ value }) => {
      onCreated(await create.mutateAsync(value));
    },
  });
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
          <form.Field name="email">
            {(field) => {
              const errors = visibleErrors(field.state.meta);
              return (
                <Field data-invalid={errors.length > 0}>
                  <FieldLabel htmlFor={`${id}-email`}>Email</FieldLabel>
                  <Input
                    id={`${id}-email`}
                    type="email"
                    autoFocus
                    placeholder="alice@example.com"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    aria-invalid={errors.length > 0}
                  />
                  <FieldDescription>
                    The address they sign in with through Cloudflare Access.
                  </FieldDescription>
                  <FieldError errors={errors} />
                </Field>
              );
            }}
          </form.Field>
          <form.Field name="nickname">
            {(field) => {
              const errors = visibleErrors(field.state.meta);
              return (
                <Field data-invalid={errors.length > 0}>
                  <FieldLabel htmlFor={`${id}-nickname`}>
                    Nickname <span className="text-muted-foreground">(optional)</span>
                  </FieldLabel>
                  <Input
                    id={`${id}-nickname`}
                    placeholder="e.g. Alice"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    aria-invalid={errors.length > 0}
                  />
                  <FieldError errors={errors} />
                </Field>
              );
            }}
          </form.Field>
          <form.Field name="role">
            {(field) => (
              <Field>
                <FieldLabel htmlFor={`${id}-role`}>Role</FieldLabel>
                <RoleSelect
                  id={`${id}-role`}
                  value={field.state.value}
                  onChange={field.handleChange}
                  aria-describedby={`${id}-role-desc`}
                />
                <FieldDescription id={`${id}-role-desc`}>
                  {ROLE_HELP[field.state.value]}
                </FieldDescription>
              </Field>
            )}
          </form.Field>
          <p className="text-sm text-muted-foreground">
            They start with a copy of the default template, and can add their own debrid accounts or
            use ones you share with them.
          </p>
          {create.isError && (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden />
              <AlertTitle>Couldn't add this person</AlertTitle>
              <AlertDescription>{errorMessage(create.error)}</AlertDescription>
            </Alert>
          )}
        </FieldGroup>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <form.Subscribe selector={(s) => s.isSubmitting}>
          {(isSubmitting) => (
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Spinner data-icon="inline-start" />}
              Add person
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
}

/** What to send the new person, and whether Access already lets them in. */
function InvitePanel({ user }: { user: User }) {
  const id = useId();
  const text = inviteText(window.location.origin, user);
  const sync = useQuery(accessSyncQuery);
  const outcome = accessSyncOutcome(user);
  const note =
    canSignInNote(outcome) ??
    (sync.data && !sync.data.enabled
      ? "Add this email to your Cloudflare Access policy by hand, or they can't sign in."
      : null);
  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor={`${id}-invite`}>Invite to send</FieldLabel>
        <Textarea id={`${id}-invite`} readOnly rows={5} value={text} className="resize-none" />
      </Field>
      <div>
        <CopyButton value={text} label="Copy invite" />
      </div>
      {note && (
        <Alert variant={outcome?.ok === false ? "destructive" : "default"}>
          {outcome?.ok ? <CircleCheckIcon aria-hidden /> : <CircleAlertIcon aria-hidden />}
          <AlertDescription>{note}</AlertDescription>
        </Alert>
      )}
    </FieldGroup>
  );
}

interface CreateUserDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Add a person, then show the invite text to send them. */
export function CreateUserDialog({ open, onOpenChange }: CreateUserDialogProps) {
  const [created, setCreated] = useState<User | null>(null);
  const close = () => onOpenChange(false);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) setCreated(null);
      }}
    >
      <DialogContent className={cn(SCROLLING_DIALOG_CONTENT, "sm:max-w-md")}>
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CircleCheckIcon className="size-5 text-primary" aria-hidden />
                {userLabel(created)} can join
              </DialogTitle>
              <DialogDescription>Send them this invite.</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <InvitePanel user={created} />
            </DialogBody>
            <DialogFooter>
              <Button onClick={close}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Add a person</DialogTitle>
              <DialogDescription>
                They sign in with this email and manage their own addons.
              </DialogDescription>
            </DialogHeader>
            {/* a fresh form each time it opens */}
            <CreateUserForm key={String(open)} onCreated={setCreated} onCancel={close} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
