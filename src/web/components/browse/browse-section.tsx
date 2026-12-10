import type { CatalogDef } from "@shared/browse.ts";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { instanceQuery } from "@/lib/api";
import { ALL_KEYS, type KeyPresence } from "@/lib/browse-settings";
import { withFieldGroup } from "@/lib/form";
import { useIsAdmin } from "@/lib/me";
import { BrowsePreviewDialog } from "./browse-preview-dialog.tsx";
import { CatalogsCard } from "./catalogs-card.tsx";
import { DetailsCard, RegionCard } from "./display-card.tsx";
import { ListSlotsCard } from "./list-slots-card.tsx";

/** Which integrations have keys (admins only: users see every option). */
function useKeyPresence(): KeyPresence {
  const info = useQuery({ ...instanceQuery, enabled: useIsAdmin() });
  const i = info.data?.integrations;
  if (!i) return ALL_KEYS;
  return {
    tmdb: i.tmdb.configured,
    mal: i.mal?.configured ?? false,
    fanart: i.fanart?.configured ?? false,
    mdblist: i.mdblist?.configured ?? false,
  };
}

interface BrowseSectionProps {
  /** set in an addon's editor: enables the catalog preview */
  addonId?: string | undefined;
}

/**
 * "Catalogs & metadata": the browse settings of a filter profile (FilterProfile.browse) plus
 * the library switch. Settings never change the installed manifest, so nothing is reinstalled.
 */
export const BrowseSection = withFieldGroup({
  defaultValues: DEFAULT_FILTERS,
  props: {} as BrowseSectionProps,
  render: function BrowseSection({ group, addonId }) {
    const id = useId();
    const keys = useKeyPresence();
    const [previewing, setPreviewing] = useState<readonly CatalogDef[] | null>(null);
    const onPreview = addonId ? setPreviewing : undefined;
    return (
      <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4">
        <div className="mt-2 flex flex-col gap-1">
          <h2 id={`${id}-heading`} className="font-heading text-lg font-medium">
            Catalogs &amp; metadata
          </h2>
          <p className="text-sm text-muted-foreground">
            The rows, search and title pages the addon adds next to its streams. Changes apply after
            saving, with no reinstall.
          </p>
        </div>
        <group.Field name="browse">
          {(field) => {
            const browse = field.state.value;
            const onChange = field.handleChange;
            return (
              <>
                <RegionCard browse={browse} onChange={onChange} />
                <group.Field name="libraryCatalog">
                  {(lib) => (
                    <CatalogsCard
                      browse={browse}
                      onChange={onChange}
                      libraryOn={lib.state.value !== false}
                      onLibraryChange={(on) => lib.handleChange(on)}
                      keys={keys}
                      {...(onPreview ? { onPreview } : {})}
                    />
                  )}
                </group.Field>
                <ListSlotsCard
                  browse={browse}
                  onChange={onChange}
                  keys={keys}
                  {...(onPreview ? { onPreview } : {})}
                />
                <DetailsCard browse={browse} onChange={onChange} keys={keys} />
                {addonId && previewing && (
                  <BrowsePreviewDialog
                    key={previewing.map((d) => `${d.type}/${d.id}`).join(",")}
                    addonId={addonId}
                    defs={previewing}
                    browse={browse}
                    onClose={() => setPreviewing(null)}
                  />
                )}
              </>
            );
          }}
        </group.Field>
      </section>
    );
  },
});
