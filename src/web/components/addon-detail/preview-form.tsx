import { useId } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAppForm, visibleErrors } from "@/lib/form";
import { buildStreamId, parseMediaId, type MediaType } from "@/lib/media-id";
import { NumberInput } from "../number-input.tsx";

const previewSchema = z
  .object({
    type: z.enum(["movie", "series"]),
    id: z.string().refine((v) => parseMediaId(v) !== null, {
      message: "Enter an IMDb id (tt…), tmdb:<id>, tvdb:<id> or an IMDb/TMDB link.",
    }),
    season: z.number().int().min(0).nullable(),
    episode: z.number().int().min(1).nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.type !== "series") return;
    if (v.season === null)
      ctx.addIssue({ code: "custom", path: ["season"], message: "Required for series." });
    if (v.episode === null)
      ctx.addIssue({ code: "custom", path: ["episode"], message: "Required for series." });
  });

interface PreviewFormProps {
  onRun: (type: MediaType, streamId: string) => void;
}

export function PreviewForm({ onRun }: PreviewFormProps) {
  const id = useId();
  const form = useAppForm({
    defaultValues: {
      type: "series" as MediaType,
      id: "",
      season: 1 as number | null,
      episode: 1 as number | null,
    },
    validators: { onChange: previewSchema },
    onSubmit: ({ value }) => {
      const parsed = parseMediaId(value.id);
      if (!parsed) return;
      const streamId = buildStreamId(parsed.id, value.type, value.season, value.episode);
      if (streamId) onRun(value.type, streamId);
    },
  });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
      className="flex flex-col gap-4"
    >
      <div className="grid gap-4 sm:grid-cols-[auto_1fr]">
        <form.Field name="type">
          {(field) => (
            <Field>
              <FieldLabel id={`${id}-type`}>Type</FieldLabel>
              <ToggleGroup
                variant="outline"
                spacing={0}
                value={[field.state.value]}
                onValueChange={(next: string[]) => {
                  if (next[0] === "movie" || next[0] === "series") field.handleChange(next[0]);
                }}
                aria-labelledby={`${id}-type`}
              >
                <ToggleGroupItem value="movie">Movie</ToggleGroupItem>
                <ToggleGroupItem value="series">Series</ToggleGroupItem>
              </ToggleGroup>
            </Field>
          )}
        </form.Field>
        <form.Field name="id">
          {(field) => {
            const errors = visibleErrors(field.state.meta);
            return (
              <Field data-invalid={errors.length > 0}>
                <FieldLabel htmlFor={`${id}-id`}>Title id or link</FieldLabel>
                <Input
                  id={`${id}-id`}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="tt0903747, tmdb:1396, tvdb:81189 or a link"
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={() => {
                    field.handleBlur();
                    const implied = parseMediaId(field.state.value)?.type;
                    if (implied) form.setFieldValue("type", implied);
                  }}
                  aria-invalid={errors.length > 0}
                />
                <FieldError errors={errors} />
              </Field>
            );
          }}
        </form.Field>
      </div>
      <form.Subscribe selector={(s) => s.values.type}>
        {(type) =>
          type === "series" && (
            <div className="grid grid-cols-2 gap-4 sm:max-w-sm">
              {(["season", "episode"] as const).map((name) => (
                <form.Field key={name} name={name}>
                  {(field) => {
                    const errors = visibleErrors(field.state.meta);
                    return (
                      <Field data-invalid={errors.length > 0}>
                        <FieldLabel htmlFor={`${id}-${name}`} className="capitalize">
                          {name}
                        </FieldLabel>
                        <NumberInput
                          id={`${id}-${name}`}
                          inputMode="numeric"
                          nullable
                          value={field.state.value}
                          onValueChange={field.handleChange}
                          onBlur={field.handleBlur}
                          aria-invalid={errors.length > 0}
                        />
                        <FieldError errors={errors} />
                      </Field>
                    );
                  }}
                </form.Field>
              ))}
            </div>
          )
        }
      </form.Subscribe>
      <div className="flex items-center gap-3">
        <Button type="submit">Run preview</Button>
        <FieldDescription>
          Runs a real search with this addon's filters and account.
        </FieldDescription>
      </div>
    </form>
  );
}
