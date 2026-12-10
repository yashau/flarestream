import { updateMeSchema, type Me } from "@shared/api.ts";
import { CircleAlertIcon } from "lucide-react";
import { useId } from "react";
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
import { errorMessage } from "@/lib/api-client";
import { useAppForm, visibleErrors } from "@/lib/form";
import { ROLE_LABELS } from "@/lib/me";
import { useUpdateMe } from "@/lib/users-api";
import { cn } from "@/lib/utils";

interface ProfileDialogProps {
  me: Me;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function ProfileForm({ me, onDone }: { me: Me; onDone: () => void }) {
  const id = useId();
  const update = useUpdateMe();
  const form = useAppForm({
    defaultValues: { nickname: me.nickname },
    validators: { onChange: updateMeSchema },
    onSubmit: async ({ value }) => {
      await update.mutateAsync({ nickname: value.nickname.trim() });
      onDone();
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
          <form.Field name="nickname">
            {(field) => {
              const errors = visibleErrors(field.state.meta);
              return (
                <Field data-invalid={errors.length > 0}>
                  <FieldLabel htmlFor={`${id}-nickname`}>Nickname</FieldLabel>
                  <Input
                    id={`${id}-nickname`}
                    autoFocus
                    placeholder={me.email ?? "e.g. Alice"}
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    aria-invalid={errors.length > 0}
                  />
                  <FieldDescription>
                    What admins and the sidebar call you. Leave empty to show your email.
                  </FieldDescription>
                  <FieldError errors={errors} />
                </Field>
              );
            }}
          </form.Field>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Email</dt>
            <dd className="break-all">{me.email ?? "None (service token)"}</dd>
            <dt className="text-muted-foreground">Role</dt>
            <dd>{ROLE_LABELS[me.role]}</dd>
          </dl>
          {update.isError && (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden />
              <AlertTitle>Couldn't save your profile</AlertTitle>
              <AlertDescription>{errorMessage(update.error)}</AlertDescription>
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

/** Your own nickname (PATCH /api/me); email and role are set by admins. */
export function ProfileDialog({ me, open, onOpenChange }: ProfileDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(SCROLLING_DIALOG_CONTENT, "sm:max-w-md")}>
        <DialogHeader>
          <DialogTitle>Profile</DialogTitle>
          <DialogDescription>How you appear in FlareStream.</DialogDescription>
        </DialogHeader>
        {/* a fresh form (current nickname) each time it opens */}
        <ProfileForm key={String(open)} me={me} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
