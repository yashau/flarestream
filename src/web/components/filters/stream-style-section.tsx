import { DEFAULT_FILTERS } from "@shared/filters.ts";
import {
  PRESET_TEMPLATES,
  STREAM_FIELD_NAMES,
  STREAM_FIELDS,
  STREAM_STYLE_INFO,
  STREAM_STYLES,
  templateProblem,
  type PresetStyle,
  type StreamStyle,
} from "@shared/stream-format.ts";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import type { Explained } from "@/lib/filter-labels";
import { visibleErrors, withFieldGroup } from "@/lib/form";
import { nextFormat } from "@/lib/stream-style";
import { ChoiceCards } from "./choice-cards.tsx";
import { FilterSection } from "./filter-section.tsx";

const STYLE_CARDS = Object.fromEntries(
  STREAM_STYLES.map((s) => [
    s,
    { title: STREAM_STYLE_INFO[s].label, description: STREAM_STYLE_INFO[s].description },
  ]),
) as Record<StreamStyle, Explained>;

const PRESETS = STREAM_STYLES.filter((s): s is PresetStyle => s !== "custom");

const TEMPLATE_FIELDS = [
  {
    key: "name",
    label: "Name template",
    description: "The left column in Stremio. Keep it short: two or three short lines.",
    rows: 3,
  },
  {
    key: "description",
    label: "Description template",
    description: "The details under each stream. Lines that come out empty are left out.",
    rows: 8,
  },
] as const;

/** The stream text style: ready-made styles, or the person's own templates. */
export const StreamStyleSection = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  render: function StreamStyleSection({ group }) {
    const id = useId();
    return (
      <FilterSection
        title="Stream text"
        description="How each stream reads in Stremio or Nuvio. Changes apply at once and never start a new search; the preview below shows the result."
      >
        <group.Field name="format">
          {(field) => (
            <ChoiceCards
              options={STREAM_STYLES}
              info={STYLE_CARDS}
              columns={2}
              value={field.state.value?.style ?? "default"}
              onChange={(style) => field.handleChange(nextFormat(field.state.value, style))}
            />
          )}
        </group.Field>
        <group.Subscribe selector={(s) => s.values.format?.style}>
          {(style) =>
            style === "custom" && (
              <>
                {TEMPLATE_FIELDS.map((tf) => (
                  <group.Field key={tf.key} name={`format.${tf.key}`}>
                    {(field) => {
                      const value = field.state.value ?? "";
                      const live = templateProblem(value);
                      const errors = live ? [{ message: live }] : visibleErrors(field.state.meta);
                      const inputId = `${id}-${tf.key}`;
                      return (
                        <Field data-invalid={errors.length > 0}>
                          <FieldLabel htmlFor={inputId}>{tf.label}</FieldLabel>
                          <Textarea
                            id={inputId}
                            rows={tf.rows}
                            className="font-mono text-base sm:text-xs"
                            spellCheck={false}
                            autoComplete="off"
                            value={value}
                            aria-invalid={errors.length > 0}
                            aria-describedby={`${inputId}-desc`}
                            onChange={(e) => field.handleChange(e.target.value)}
                            onBlur={field.handleBlur}
                          />
                          <FieldDescription id={`${inputId}-desc`}>
                            {tf.description}
                          </FieldDescription>
                          <FieldError errors={errors} />
                        </Field>
                      );
                    }}
                  </group.Field>
                ))}
                <group.Field name="format">
                  {(field) => (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-muted-foreground">Start again from</span>
                      {PRESETS.map((p) => (
                        <Button
                          key={p}
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            field.handleChange({ style: "custom", ...PRESET_TEMPLATES[p] })
                          }
                        >
                          {STREAM_STYLE_INFO[p].label}
                        </Button>
                      ))}
                    </div>
                  )}
                </group.Field>
                <TemplateHelp />
              </>
            )
          }
        </group.Subscribe>
      </FilterSection>
    );
  },
});

function TemplateHelp() {
  return (
    <details className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Placeholders and syntax</summary>
      <ul className="mt-3 flex flex-col gap-1 text-muted-foreground">
        <li>
          <code>{"{field}"}</code> the field's text, empty when unknown.
        </li>
        <li>
          <code>{"{?field}…{/field}"}</code> only when the field has text;{" "}
          <code>{"{!field}…{/field}"}</code> only when it is empty.
        </li>
        <li>
          <code>{'{join:" • "}{a}{|}{b}{/join}'}</code> the parts that have text, joined by the
          separator.
        </li>
        <li>
          <code>{"{{"}</code> and <code>{"}}"}</code> write a literal brace. Plain text only: no
          &lt; or &gt;.
        </li>
      </ul>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {STREAM_FIELD_NAMES.map((name) => (
          <div key={name} className="contents">
            <dt>
              <code>{`{${name}}`}</code>
            </dt>
            <dd className="text-muted-foreground">
              {STREAM_FIELDS[name].label}, e.g. {STREAM_FIELDS[name].example}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
