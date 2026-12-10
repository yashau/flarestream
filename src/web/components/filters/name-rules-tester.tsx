import type { FilterProfile } from "@shared/filters.ts";
import { useId, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { checkNames, DEFAULT_TEST_NAMES, NAME_DROP_LABEL } from "@/lib/name-rules-check";

/** "Test against sample names": one name per line, with what the name rules make of each. */
export function NameRulesTester({ profile }: { profile: FilterProfile }) {
  const id = useId();
  const [text, setText] = useState(DEFAULT_TEST_NAMES);
  const checks = useMemo(() => checkNames(text, profile), [text, profile]);
  return (
    <Field>
      <FieldLabel htmlFor={`${id}-names`}>Test against sample names</FieldLabel>
      <Textarea
        id={`${id}-names`}
        className="min-h-24 font-mono text-base sm:text-xs"
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-describedby={`${id}-names-desc`}
      />
      <FieldDescription id={`${id}-names-desc`}>
        One release name per line. Only the patterns and groups above are applied here; the Preview
        below runs every rule.
      </FieldDescription>
      {checks.length > 0 && (
        <ul className="flex flex-col divide-y rounded-lg border" aria-live="polite">
          {checks.map((c, i) => (
            <li key={`${i}-${c.name}`} className="flex flex-col gap-1.5 p-3 text-sm">
              <span className="font-mono text-xs [overflow-wrap:anywhere]">{c.name}</span>
              <div className="flex flex-wrap gap-1.5">
                {c.dropped ? (
                  <Badge variant="destructive">{NAME_DROP_LABEL[c.dropped]}</Badge>
                ) : (
                  <Badge variant="secondary">Kept</Badge>
                )}
                {c.pattern !== null && (
                  <Badge variant="outline">Preferred pattern #{c.pattern}</Badge>
                )}
                {c.preferredGroup !== null && (
                  <Badge variant="outline">Preferred group #{c.preferredGroup}</Badge>
                )}
                <Badge variant="outline" className="text-muted-foreground">
                  {c.group ? `Group: ${c.group}` : "No group found"}
                </Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Field>
  );
}
