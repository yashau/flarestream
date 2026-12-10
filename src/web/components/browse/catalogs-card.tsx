import type { BrowseSettings, CatalogDef } from "@shared/browse.ts";
import { InfoIcon } from "lucide-react";
import { useId, useMemo } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import {
  CATALOG_GROUPS,
  catalogRows,
  isCatalogOn,
  keyNote,
  setCatalog,
  type KeyPresence,
} from "@/lib/browse-settings";
import { FilterSection } from "../filters/filter-section.tsx";
import { SwitchRow } from "../switch-row.tsx";
import { CatalogRow } from "./catalog-row.tsx";

interface CatalogsCardProps {
  browse: BrowseSettings | undefined;
  onChange: (next: BrowseSettings) => void;
  /** the debrid library row is the separate libraryCatalog switch */
  libraryOn: boolean;
  onLibraryChange: (on: boolean) => void;
  keys: KeyPresence;
  onPreview?: (defs: readonly CatalogDef[]) => void;
}

/** Per-catalog switches, grouped as people meet them: home, anime, Discover, search, library. */
export function CatalogsCard({
  browse,
  onChange,
  libraryOn,
  onLibraryChange,
  keys,
  onPreview,
}: CatalogsCardProps) {
  const id = useId();
  const groups = useMemo(catalogRows, []);
  return (
    <FilterSection
      title="Catalogs"
      description="Which rows the addon fills. A row that is off, or has nothing to show, is hidden; nothing needs reinstalling."
    >
      <Alert>
        <InfoIcon aria-hidden />
        <AlertDescription>
          Row names and their order are fixed in Stremio and the same for everyone. Nuvio users can
          rename and reorder rows on their own device.
        </AlertDescription>
      </Alert>
      {CATALOG_GROUPS.map((g) => (
        <FieldSet key={g.key}>
          <FieldLegend variant="label">{g.title}</FieldLegend>
          <FieldDescription>{g.description}</FieldDescription>
          {g.key === "library" ? (
            // one switch for both types (the libraryCatalog setting)
            <SwitchRow
              id={`${id}-library`}
              title="Show debrid library catalog"
              description="Lists what the debrid account has downloaded as a searchable “Debrid library” row for movies and series, last on the home board."
              checked={libraryOn}
              onCheckedChange={onLibraryChange}
            />
          ) : (
            <div className="flex flex-col gap-2">
              {groups[g.key].map((row) => (
                <CatalogRow
                  key={row.id}
                  row={row}
                  isOn={(def) => isCatalogOn(browse, def)}
                  onToggle={(def, on) => onChange(setCatalog(browse, def, on))}
                  note={keyNote(row.defs, keys)}
                  {...(onPreview ? { onPreview } : {})}
                />
              ))}
            </div>
          )}
        </FieldSet>
      ))}
    </FilterSection>
  );
}
