import { SOURCE_KINDS, SOURCE_KIND_INFO, type Source, type SourceKind } from "@shared/api.ts";
import { CircleAlertIcon } from "lucide-react";
import { useId, useState } from "react";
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
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { errorMessage } from "@/lib/api-client";
import type { Explained } from "@/lib/filter-labels";
import {
  configFields,
  emptySourceForm,
  sourceFormErrors,
  sourceFormFromSource,
  toSourceInput,
  toSourcePatch,
  type SourceFormValues,
} from "@/lib/source-form";
import { useCreateSource, useUpdateSource } from "@/lib/sources-api";
import { ChoiceCards } from "../filters/choice-cards.tsx";
import { SecretInput } from "../secret-input.tsx";
import { ConfigFieldInput } from "./config-field-input.tsx";

/** One line per kind for the kind picker; kinds without one get a generic line. */
const KIND_BLURB: Partial<Record<SourceKind, string>> = {
  prowlarr: "Searches every indexer in your Prowlarr.",
  torznab: "Any Torznab endpoint, e.g. Jackett or a single indexer.",
  "stremio-addon": "Takes torrents from another Stremio stream addon.",
  "debrid-library": "What's already in the playing person's debrid account.",
};

const CREATABLE = SOURCE_KINDS.filter((k) => SOURCE_KIND_INFO[k].creatable);

const KIND_CHOICES = Object.fromEntries(
  CREATABLE.map((k) => {
    const info = SOURCE_KIND_INFO[k];
    const fallback = info.secret === "none" ? "No settings needed." : `Needs: ${info.secretLabel}.`;
    return [k, { title: info.label, description: KIND_BLURB[k] ?? fallback }];
  }),
) as Record<SourceKind, Explained>;

function SourceForm({ existing, onDone }: { existing: Source | null; onDone: () => void }) {
  const id = useId();
  const create = useCreateSource();
  const update = useUpdateSource(existing?.id ?? "");
  const [values, setValues] = useState<SourceFormValues>(() =>
    existing ? sourceFormFromSource(existing) : emptySourceForm(CREATABLE[0] ?? "torznab"),
  );
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [submitted, setSubmitted] = useState(false);
  const mutation = existing ? update : create;

  const errors = sourceFormErrors(values, existing);
  const shownError = (key: string) => (submitted || touched.has(key) ? errors[key] : undefined);
  const touch = (key: string) => setTouched((t) => new Set(t).add(key));
  const info = SOURCE_KIND_INFO[values.kind];
  const fields = configFields(values.kind);

  const submit = () => {
    setSubmitted(true);
    if (Object.keys(errors).length > 0) {
      // take the person to the first problem, once the errors have rendered
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>(`[data-source-form="${id}"] [aria-invalid="true"]`)
          ?.focus();
      });
      return;
    }
    if (existing) {
      const patch = toSourcePatch(values, existing);
      if (Object.keys(patch).length === 0) return onDone();
      update.mutate(patch, { onSuccess: onDone });
    } else {
      create.mutate(toSourceInput(values), { onSuccess: onDone });
    }
  };

  const secretHelp = existing?.hasSecret
    ? `Saved: ••••${existing.keyHint ?? ""}. Leave empty to keep it.`
    : info.secret === "optional"
      ? "Only if the endpoint needs one."
      : undefined;

  return (
    <form
      noValidate
      autoComplete="off"
      data-source-form={id}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <FieldGroup>
        {!existing && (
          <FieldSet>
            <FieldLegend variant="label" id={`${id}-kind`}>
              Kind
            </FieldLegend>
            <ChoiceCards
              options={CREATABLE}
              info={KIND_CHOICES}
              value={values.kind}
              onChange={(kind) =>
                // settings differ per kind: start them fresh, keep the name
                setValues((v) => ({ ...emptySourceForm(kind), name: v.name }))
              }
              aria-labelledby={`${id}-kind`}
            />
          </FieldSet>
        )}
        <Field data-invalid={shownError("name") ? true : undefined}>
          <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
          <Input
            id={`${id}-name`}
            autoComplete="off"
            placeholder={`e.g. My ${info.label}`}
            value={values.name}
            onChange={(e) => setValues((v) => ({ ...v, name: e.target.value }))}
            onBlur={() => touch("name")}
            aria-invalid={shownError("name") ? true : undefined}
          />
          <FieldError errors={shownError("name") ? [{ message: shownError("name") }] : []} />
        </Field>
        {info.secret !== "none" && (
          <Field data-invalid={shownError("secret") ? true : undefined}>
            <FieldLabel htmlFor={`${id}-secret`}>
              {info.secretLabel}
              {info.secret === "optional" && " (optional)"}
            </FieldLabel>
            <SecretInput
              id={`${id}-secret`}
              value={values.secret}
              onChange={(secret) => setValues((v) => ({ ...v, secret }))}
              onBlur={() => touch("secret")}
              invalid={shownError("secret") !== undefined}
              placeholder={existing?.hasSecret ? "Keep the saved one" : undefined}
            />
            <FieldDescription>
              {secretHelp ? `${secretHelp} ` : ""}Stored encrypted; never shown again.
            </FieldDescription>
            <FieldError errors={shownError("secret") ? [{ message: shownError("secret") }] : []} />
          </Field>
        )}
        {existing?.hasSecret && info.secret === "optional" && values.secret.trim() === "" && (
          <Field orientation="horizontal">
            <Checkbox
              id={`${id}-clear`}
              checked={values.clearSecret}
              onCheckedChange={(clearSecret) => setValues((v) => ({ ...v, clearSecret }))}
            />
            <FieldLabel htmlFor={`${id}-clear`} className="font-normal">
              Remove the saved {info.secretLabel}
            </FieldLabel>
          </Field>
        )}
        {fields.map((field) => (
          <ConfigFieldInput
            key={`${values.kind}-${field.key}`}
            id={id}
            field={field}
            value={values.config[field.key] ?? null}
            onChange={(value) =>
              setValues((v) => ({ ...v, config: { ...v.config, [field.key]: value } }))
            }
            onBlur={() => touch(`config.${field.key}`)}
            error={shownError(`config.${field.key}`)}
          />
        ))}
        {mutation.isError && (
          <Alert variant="destructive">
            <CircleAlertIcon aria-hidden />
            <AlertTitle>{existing ? "Couldn't save" : "Couldn't add the source"}</AlertTitle>
            <AlertDescription>{errorMessage(mutation.error)}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending && <Spinner data-icon="inline-start" />}
            {existing ? "Save" : "Add source"}
          </Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  );
}

interface SourceDialogProps {
  open: boolean;
  /** the source to edit; null to add one */
  source: Source | null;
  onOpenChange: (open: boolean) => void;
}

export function SourceDialog({ open, source, onOpenChange }: SourceDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="break-words">
            {source ? `Edit ${source.name}` : "Add source"}
          </DialogTitle>
          <DialogDescription>
            {source ? SOURCE_KIND_INFO[source.kind].label : "Where addons look for torrents."}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <SourceForm
            key={source?.id ?? "new"}
            existing={source}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
