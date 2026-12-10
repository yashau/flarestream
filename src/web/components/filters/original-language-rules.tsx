import {
  DEFAULT_FILTERS,
  MAX_ORIGINAL_LANGUAGE_RULES,
  type OriginalLanguageRule,
} from "@shared/filters.ts";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { withFieldGroup } from "@/lib/form";
import { describeRule, moveRule, NEW_RULE, ruleChoices, type Choice } from "@/lib/language-choices";

interface PickerProps {
  id: string;
  label: string;
  items: Choice[];
  value: string;
  onChange: (value: string) => void;
}

function Picker({ id, label, items, value, onChange }: PickerProps) {
  return (
    // side by side (sm+), a label that wraps to two lines must not push its select below the
    // others: the grid row stretches every field to one height and the select sits at the bottom
    <Field className="sm:justify-between">
      <FieldLabel htmlFor={id} className="text-muted-foreground">
        {label}
      </FieldLabel>
      <Select
        items={items}
        value={value}
        onValueChange={(next) => {
          const item = items.find((c) => c.value === next);
          if (item) onChange(item.value);
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {items.map((c) => (
            <SelectItem key={c.value} value={c.value}>
              {c.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

/**
 * Ordered "when the original language is X, prefer audio Y with subtitles Z" rules. The first
 * matching rule applies; rules only rank, they never hide a release.
 */
export const OriginalLanguageRules = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  render: function OriginalLanguageRules({ group }) {
    const id = useId();
    return (
      <group.Field name="originalLanguageRules">
        {(field) => {
          const rules = field.state.value ?? [];
          const set = (next: OriginalLanguageRule[]) => field.handleChange(next);
          const patch = (index: number, change: Partial<OriginalLanguageRule>) =>
            set(rules.map((r, i) => (i === index ? { ...r, ...change } : r)));
          return (
            <FieldSet>
              <FieldLegend variant="label">Original-language rules</FieldLegend>
              <FieldDescription>
                For titles in a given original language, rank releases with the preferred audio (and
                detected subtitles) first, above resolution and source — after cached releases. The
                first matching rule applies. Nothing is hidden.
              </FieldDescription>
              {rules.length > 0 && (
                <ol className="flex flex-col gap-3">
                  {rules.map((rule, index) => {
                    const choices = ruleChoices(rule);
                    const rowId = `${id}-rule-${index}`;
                    return (
                      <li key={rowId} className="flex flex-col gap-3 rounded-lg border p-3">
                        <div className="flex items-start gap-2">
                          {/* padded to the buttons' height (28 px, 44 px on touch) so the first
                              line shares their centre line */}
                          <p className="min-w-0 flex-1 py-1 text-sm font-medium pointer-coarse:py-3">
                            {index + 1}. {describeRule(rule)}
                          </p>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Move rule ${index + 1} up`}
                              disabled={index === 0}
                              onClick={() => set(moveRule(rules, index, -1))}
                            >
                              <ArrowUpIcon aria-hidden />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Move rule ${index + 1} down`}
                              disabled={index === rules.length - 1}
                              onClick={() => set(moveRule(rules, index, 1))}
                            >
                              <ArrowDownIcon aria-hidden />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Remove rule ${index + 1}`}
                              onClick={() => set(rules.filter((_, i) => i !== index))}
                            >
                              <XIcon aria-hidden />
                            </Button>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <Picker
                            id={`${rowId}-when`}
                            label="When original language is"
                            items={choices.when}
                            value={rule.whenOriginal}
                            onChange={(whenOriginal) => patch(index, { whenOriginal })}
                          />
                          <Picker
                            id={`${rowId}-audio`}
                            label="Prefer audio"
                            items={choices.audio}
                            value={rule.preferAudio}
                            onChange={(preferAudio) => patch(index, { preferAudio })}
                          />
                          <Picker
                            id={`${rowId}-subs`}
                            label="With subtitles"
                            items={choices.subtitles}
                            value={rule.preferSubtitles ?? "none"}
                            onChange={(s) =>
                              patch(index, { preferSubtitles: s === "none" ? null : s })
                            }
                          />
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={rules.length >= MAX_ORIGINAL_LANGUAGE_RULES}
                  onClick={() => set([...rules, { ...NEW_RULE }])}
                >
                  <PlusIcon data-icon="inline-start" aria-hidden />
                  Add rule
                </Button>
              </div>
            </FieldSet>
          );
        }}
      </group.Field>
    );
  },
});
