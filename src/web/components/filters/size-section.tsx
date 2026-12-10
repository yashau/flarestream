import { DEFAULT_FILTERS, SEASON_PACK_MODES } from "@shared/filters.ts";
import { useId } from "react";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { SEASON_PACK_INFO } from "@/lib/filter-labels";
import { visibleErrors, withFieldGroup } from "@/lib/form";
import { NumberInput } from "../number-input.tsx";
import { ChoiceCards } from "./choice-cards.tsx";
import { FilterSection } from "./filter-section.tsx";
import { ResolutionSizes } from "./resolution-sizes.tsx";
import { SwitchRow } from "../switch-row.tsx";

const SIZE_FIELDS = [
  {
    key: "movieSizeGb",
    title: "Movie size",
    description: "Per file.",
  },
  {
    key: "episodeSizeGb",
    title: "Episode size",
    description:
      "Size of one episode. For season packs it's the pack divided by its episode count; packs whose episode count isn't known aren't limited.",
  },
] as const;

export const SizeSection = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  render: function SizeSection({ group }) {
    const id = useId();
    return (
      <FilterSection title="Size & availability" description="Leave a size box empty for no limit.">
        {SIZE_FIELDS.map(({ key, title, description }) => (
          <FieldSet key={key}>
            <FieldLegend variant="label">{title}</FieldLegend>
            <FieldDescription>{description}</FieldDescription>
            <div className="grid grid-cols-2 gap-3">
              {(["min", "max"] as const).map((bound) => (
                <group.Field key={bound} name={`${key}.${bound}`}>
                  {(field) => {
                    const errors = visibleErrors(field.state.meta);
                    const inputId = `${id}-${key}-${bound}`;
                    return (
                      <Field data-invalid={errors.length > 0}>
                        <FieldLabel htmlFor={inputId} className="text-muted-foreground">
                          {bound === "min" ? "Minimum" : "Maximum"}
                        </FieldLabel>
                        <NumberInput
                          id={inputId}
                          nullable
                          suffix="GB"
                          placeholder="No limit"
                          value={field.state.value}
                          onValueChange={field.handleChange}
                          onBlur={field.handleBlur}
                          aria-invalid={errors.length > 0}
                        />
                        <FieldError errors={errors} />
                      </Field>
                    );
                  }}
                </group.Field>
              ))}
            </div>
          </FieldSet>
        ))}

        <group.Field name="sizeByResolution">
          {(field) => (
            <FieldSet>
              <FieldLegend variant="label" id={`${id}-per-res`}>
                Size per resolution
              </FieldLegend>
              <FieldDescription>
                Extra limits for one resolution, e.g. 4K movies of at least 15 GB. They apply on top
                of the limits above.
              </FieldDescription>
              <ResolutionSizes
                value={field.state.value}
                onChange={field.handleChange}
                aria-labelledby={`${id}-per-res`}
              />
            </FieldSet>
          )}
        </group.Field>

        <group.Field name="bitrateMbps">
          {(field) => {
            const range = field.state.value ?? { min: null, max: null };
            const set = (bound: "min" | "max", v: number | null) => {
              const next = { ...range, [bound]: v };
              field.handleChange(next.min === null && next.max === null ? undefined : next);
            };
            return (
              <FieldSet>
                <FieldLegend variant="label">Bitrate</FieldLegend>
                <FieldDescription>
                  Estimated from the file size and the running time in the title's metadata (a
                  typical episode's for series). Results whose bitrate can't be estimated are kept.
                  Roughly: 1080p web 5–10 Mb/s, 1080p BluRay 15–30, 4K REMUX 50+.
                </FieldDescription>
                <div className="grid grid-cols-2 gap-3">
                  {(["min", "max"] as const).map((bound) => (
                    <Field key={bound}>
                      <FieldLabel
                        htmlFor={`${id}-bitrate-${bound}`}
                        className="text-muted-foreground"
                      >
                        {bound === "min" ? "Minimum" : "Maximum"}
                      </FieldLabel>
                      <NumberInput
                        id={`${id}-bitrate-${bound}`}
                        nullable
                        suffix="Mb/s"
                        placeholder="No limit"
                        value={range[bound]}
                        onValueChange={(v) => set(bound, v)}
                        onBlur={field.handleBlur}
                      />
                    </Field>
                  ))}
                </div>
              </FieldSet>
            );
          }}
        </group.Field>

        <group.Field name="seasonPacks">
          {(field) => (
            <FieldSet>
              <FieldLegend variant="label" id={`${id}-packs`}>
                Season packs
              </FieldLegend>
              <ChoiceCards
                options={SEASON_PACK_MODES}
                info={SEASON_PACK_INFO}
                value={field.state.value}
                onChange={field.handleChange}
                columns={3}
                aria-labelledby={`${id}-packs`}
              />
            </FieldSet>
          )}
        </group.Field>

        <group.Field name="cachedOnly">
          {(field) => (
            <SwitchRow
              id={`${id}-cached`}
              title="Cached only"
              description="On: only results the debrid service already has, so everything starts instantly. Off on a TorBox account: uncached results are listed after cached ones, and playing one queues a download on TorBox that plays when it's ready (up to 5 per person per hour). Real-Debrid stays cached-only."
              checked={field.state.value}
              onCheckedChange={(checked) => field.handleChange(checked)}
            />
          )}
        </group.Field>

        <group.Field name="precacheNext">
          {(field) => (
            <SwitchRow
              id={`${id}-precache`}
              title="Prepare the next episode"
              description="After an episode plays, the debrid service is asked to get the next one ready. Nothing happens when it's already cached or in the same season pack. On TorBox an uncached next episode is queued (it counts toward the 5 downloads per person per hour and needs a free slot); Real-Debrid is never asked to download."
              checked={field.state.value === true}
              onCheckedChange={field.handleChange}
            />
          )}
        </group.Field>

        <group.Field name="hideUnreleased">
          {(field) => (
            <SwitchRow
              id={`${id}-unreleased`}
              title="Hide titles not out yet"
              description="Before a movie's digital or disc release, and before an episode airs, what turns up is almost always fake or recorded in a cinema. Uses TMDB and TVDB dates; a movie with no digital date counts as out 120 days after it reached cinemas. Torrents already in the person's library still show."
              checked={field.state.value === true}
              onCheckedChange={field.handleChange}
            />
          )}
        </group.Field>

        <group.Field name="showAdult">
          {(field) => (
            <SwitchRow
              id={`${id}-adult`}
              title="Show adult content"
              description="Off (the default): stream lists hide titles TMDB marks as adult and releases named like adult content (an XXX tag or a known adult studio). Catalogs have their own age limit under Catalogs."
              checked={field.state.value === true}
              onCheckedChange={field.handleChange}
            />
          )}
        </group.Field>

        <group.Field name="minSeeders">
          {(field) => {
            const errors = visibleErrors(field.state.meta);
            return (
              <Field data-invalid={errors.length > 0} className="sm:max-w-xs">
                <FieldLabel htmlFor={`${id}-seeders`}>Minimum seeders</FieldLabel>
                <NumberInput
                  id={`${id}-seeders`}
                  inputMode="numeric"
                  value={field.state.value}
                  onValueChange={(v) => field.handleChange(v ?? 0)}
                  onBlur={field.handleBlur}
                  aria-invalid={errors.length > 0}
                />
                <FieldDescription>
                  0 = no minimum. Ignored for cached results, which don't need seeders.
                </FieldDescription>
                <FieldError errors={errors} />
              </Field>
            );
          }}
        </group.Field>
      </FilterSection>
    );
  },
});
