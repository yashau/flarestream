import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { FILTER_FIELDS } from "@/lib/filter-fields";
import { withFieldGroup } from "@/lib/form";
import { BrowseSection } from "../browse/browse-section.tsx";
import { AudioSection } from "./audio-section.tsx";
import { FormatPreview } from "./format-preview.tsx";
import { HdrSection } from "./hdr-section.tsx";
import { PreferencesSection } from "./preferences-section.tsx";
import { QualitySection } from "./quality-section.tsx";
import { RankingSection } from "./ranking-section.tsx";
import { ReleaseNamesSection } from "./release-names-section.tsx";
import { SizeSection } from "./size-section.tsx";
import { SourcesSection } from "./sources-section.tsx";
import { StreamStyleSection } from "./stream-style-section.tsx";
import { TextSection } from "./text-section.tsx";

/**
 * The full filter editor, as a field group over a FilterProfile.
 * Use inside any form whose values contain a FilterProfile: `<FilterEditor form={form} fields="filters" />`.
 * Validation comes from the host form's schema (filterProfileSchema nested under `filters`).
 */
export const FilterEditor = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  props: {} as { addonId?: string | undefined },
  render: function FilterEditor({ group, addonId }) {
    return (
      <div className="flex flex-col gap-4">
        <QualitySection form={group} fields={FILTER_FIELDS} />
        <HdrSection form={group} fields={FILTER_FIELDS} />
        <AudioSection form={group} fields={FILTER_FIELDS} />
        <SizeSection form={group} fields={FILTER_FIELDS} />
        <TextSection form={group} fields={FILTER_FIELDS} />
        <ReleaseNamesSection form={group} fields={FILTER_FIELDS} />
        <SourcesSection form={group} fields={FILTER_FIELDS} />
        <PreferencesSection form={group} fields={FILTER_FIELDS} />
        <RankingSection form={group} fields={FILTER_FIELDS} />
        <StreamStyleSection form={group} fields={FILTER_FIELDS} />
        <group.Subscribe selector={(s) => s.values}>
          {(profile) => <FormatPreview profile={profile} />}
        </group.Subscribe>
        <BrowseSection form={group} fields={FILTER_FIELDS} addonId={addonId} />
      </div>
    );
  },
});
