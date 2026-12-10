import {
  BROWSE_DEFAULTS,
  CERTIFICATIONS,
  RATING_SOURCES,
  resolveBrowse,
  type BrowseSettings,
} from "@shared/browse.ts";
import { useId, useMemo } from "react";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import {
  LANGUAGES,
  RATING_LABELS,
  REGIONS,
  withCurrent,
  type KeyPresence,
} from "@/lib/browse-settings";
import { titlesOnly } from "@/lib/filter-labels";
import { FilterSection } from "../filters/filter-section.tsx";
import { RankedList } from "../filters/ranked-list.tsx";
import { SwitchRow } from "../switch-row.tsx";
import { BrowseSelect } from "./browse-select.tsx";

const CERT_OPTIONS: [string, string][] = [
  ["", "No limit"],
  ...CERTIFICATIONS.map((c): [string, string] => [c, `Up to ${c}`]),
];

interface CardProps {
  browse: BrowseSettings | undefined;
  onChange: (next: BrowseSettings) => void;
}

/** Sets one setting; the default value is dropped so the profile stays minimal. */
function setter({ browse, onChange }: CardProps) {
  return <K extends keyof BrowseSettings>(key: K, value: BrowseSettings[K] | undefined) => {
    const next: BrowseSettings = { ...browse };
    const def: unknown = BROWSE_DEFAULTS[key as keyof typeof BROWSE_DEFAULTS];
    const same =
      Array.isArray(def) && Array.isArray(value)
        ? JSON.stringify(def) === JSON.stringify(value)
        : value === undefined || value === def;
    if (same) delete next[key];
    else next[key] = value;
    onChange(next);
  };
}

/** Where the person lives and reads: first, because the US default is rarely right. */
export function RegionCard(props: CardProps) {
  const id = useId();
  const b = resolveBrowse(props.browse);
  const set = setter(props);
  return (
    <FilterSection
      title="Country & language"
      description="Set these first: they decide streaming services, release dates, age ratings and tonight's TV schedule. The default is the United States."
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <BrowseSelect
          id={`${id}-region`}
          label="Country"
          options={withCurrent(REGIONS, b.region)}
          value={b.region}
          onChange={(v) => set("region", v)}
        />
        <BrowseSelect
          id={`${id}-language`}
          label="Language"
          description="Titles and descriptions, where TMDB has them; English otherwise."
          options={withCurrent(LANGUAGES, b.language)}
          value={b.language}
          onChange={(v) => set("language", v)}
        />
      </div>
    </FilterSection>
  );
}

/** Age rating, adult titles, unreleased titles, title pages and the ratings line. */
export function DetailsCard(props: CardProps & { keys: KeyPresence }) {
  const id = useId();
  const b = resolveBrowse(props.browse);
  const set = setter(props);
  const ratingInfo = useMemo(() => titlesOnly(RATING_LABELS), []);
  return (
    <FilterSection
      title="Content & title pages"
      description="What catalogs leave out, and what title pages show."
    >
      <BrowseSelect
        id={`${id}-cert`}
        label="Highest age rating"
        description="Titles rated higher (US ratings, matched to the country where TMDB knows them) are left out of catalogs and search."
        options={CERT_OPTIONS}
        value={b.maxCertification ?? ""}
        onChange={(v) =>
          set(
            "maxCertification",
            CERTIFICATIONS.find((c) => c === v),
          )
        }
      />
      <SwitchRow
        id={`${id}-adult`}
        title="Include adult titles"
        description="Off: titles TMDB marks as adult never appear."
        checked={b.includeAdult}
        onCheckedChange={(on) => set("includeAdult", on)}
      />
      <SwitchRow
        id={`${id}-unreleased`}
        title="Hide unreleased titles in catalogs"
        description="Leaves out titles that are not out yet (the Upcoming rows still show them)."
        checked={b.hideUnreleased}
        onCheckedChange={(on) => set("hideUnreleased", on)}
      />
      <SwitchRow
        id={`${id}-meta`}
        title="FlareStream title pages"
        description="Off: Stremio and Nuvio show Cinemeta's pages for IMDb titles instead (the catalogs still work)."
        checked={b.meta}
        onCheckedChange={(on) => set("meta", on)}
      />
      <SwitchRow
        id={`${id}-ratings`}
        title="Ratings line"
        description={
          props.keys.mdblist
            ? "Adds a line such as “IMDb 8.1 · RT 94%” to descriptions."
            : "Adds a line such as “IMDb 8.1 · RT 94%” to descriptions. Needs the MDBList key, which this instance lacks: only the IMDb rating shows."
        }
        checked={b.ratingsLine}
        onCheckedChange={(on) => set("ratingsLine", on)}
      />
      {b.ratingsLine && (
        <FieldSet>
          <FieldLegend variant="label" id={`${id}-sources`}>
            Ratings shown, in order
          </FieldLegend>
          <RankedList
            options={RATING_SOURCES}
            info={ratingInfo}
            value={b.ratingSources}
            onChange={(v) => set("ratingSources", v)}
            addLabel="Add a rating"
            emptyText="None: the line is left out."
            aria-labelledby={`${id}-sources`}
          />
          <FieldDescription>A rating a title does not have is skipped.</FieldDescription>
        </FieldSet>
      )}
    </FilterSection>
  );
}
