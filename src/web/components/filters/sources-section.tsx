import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { TriangleAlertIcon } from "lucide-react";
import { useId } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { withFieldGroup } from "@/lib/form";
import { useIsAdmin } from "@/lib/me";
import { pickRows, startPicking, togglePicked } from "@/lib/source-pick";
import { sourcesQuery } from "@/lib/sources-api";
import { QueryError } from "../query-error.tsx";
import { SwitchRow } from "../switch-row.tsx";
import { FilterSection } from "./filter-section.tsx";

export const SourcesSection = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  render: function SourcesSection({ group }) {
    const id = useId();
    const admin = useIsAdmin();
    // sources are managed by admins (GET /api/sources is admin-only)
    const sources = useQuery({ ...sourcesQuery, enabled: admin });
    if (!admin) {
      return (
        <FilterSection
          title="Sources"
          description="Where searches with these filters look for torrents."
        >
          <group.Subscribe selector={(s) => s.values.sources}>
            {(picked) => (
              <p className="text-sm text-muted-foreground">
                {picked === undefined
                  ? "Searches use every source the admin has enabled."
                  : `Searches use ${picked.length} ${picked.length === 1 ? "source" : "sources"} picked by an admin.`}
              </p>
            )}
          </group.Subscribe>
        </FilterSection>
      );
    }
    return (
      <FilterSection
        title="Sources"
        description="Where searches with these filters look for torrents."
      >
        <group.Field name="sources">
          {(field) => {
            const picked = field.state.value;
            const all = picked === undefined;
            const list = sources.data ?? [];
            const order = [...list].sort((a, b) => a.position - b.position).map((s) => s.id);
            return (
              <>
                <SwitchRow
                  id={`${id}-all`}
                  title="All enabled sources"
                  description={
                    <>
                      Includes sources added later. Turn off to pick some; manage them on the{" "}
                      <Link to="/sources">Sources</Link> page.
                    </>
                  }
                  checked={all}
                  disabled={!all && !sources.data}
                  onCheckedChange={(on) =>
                    field.handleChange(on ? undefined : startPicking(sources.data ?? []))
                  }
                />
                {!all &&
                  (sources.isPending ? (
                    <Skeleton className="h-24" />
                  ) : sources.isError ? (
                    <QueryError error={sources.error} onRetry={() => void sources.refetch()} />
                  ) : (
                    <FieldSet>
                      <FieldLegend variant="label" id={`${id}-pick`}>
                        Search only
                      </FieldLegend>
                      <div
                        className="grid gap-2 sm:grid-cols-2"
                        role="group"
                        aria-invalid={picked.length === 0 || undefined}
                        aria-describedby={picked.length === 0 ? `${id}-empty` : undefined}
                        aria-labelledby={`${id}-pick`}
                      >
                        {pickRows(list, picked).map((row) => (
                          <FieldLabel key={row.id} htmlFor={`${id}-${row.id}`}>
                            <Field orientation="horizontal">
                              <Checkbox
                                id={`${id}-${row.id}`}
                                checked={row.checked}
                                disabled={row.locked}
                                onCheckedChange={(on) =>
                                  field.handleChange(togglePicked(picked, row.id, on, order))
                                }
                              />
                              <FieldContent className="min-w-0">
                                <FieldTitle className="w-full break-words">{row.name}</FieldTitle>
                                <FieldDescription className="[overflow-wrap:anywhere]">
                                  {row.detail}
                                </FieldDescription>
                              </FieldContent>
                            </Field>
                          </FieldLabel>
                        ))}
                      </div>
                      {picked.length === 0 && (
                        <Alert variant="destructive" id={`${id}-empty`} role="alert">
                          <TriangleAlertIcon aria-hidden />
                          <AlertDescription>
                            Pick at least one source, or turn on "All enabled sources". These
                            filters can't be saved with none.
                          </AlertDescription>
                        </Alert>
                      )}
                    </FieldSet>
                  ))}
              </>
            );
          }}
        </group.Field>
      </FilterSection>
    );
  },
});
