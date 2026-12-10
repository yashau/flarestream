import {
  BROWSE_DEFAULTS,
  CERTIFICATIONS,
  resolveBrowse,
  type BrowseSettings,
} from "@shared/browse.ts";
import { useId } from "react";
import { LANGUAGES, REGIONS, withCurrent, type KeyPresence } from "@/lib/browse-settings";
import { FilterSection } from "../filters/filter-section.tsx";
import { SwitchRow } from "../switch-row.tsx";
import { BrowseSelect } from "./browse-select.tsx";

const CERT_OPTIONS: [string, string][] = [
  ["", "No limit"],
  ...CERTIFICATIONS.map((c): [string, string] => [c, `Up to ${c}`]),
];

interface DisplayCardProps {
  browse: BrowseSettings | undefined;
  onChange: (next: BrowseSettings) => void;
  keys: KeyPresence;
}

/** Region, language, age rating, adult titles, and what title pages show. */
export function DisplayCard({ browse, onChange, keys }: DisplayCardProps) {
  const id = useId();
  const b = resolveBrowse(browse);
  /** sets one setting; the default value is dropped so the profile stays minimal */
  const set = <K extends keyof BrowseSettings>(key: K, value: BrowseSettings[K] | undefined) => {
    const next: BrowseSettings = { ...browse };
    const def = (BROWSE_DEFAULTS as unknown as Record<string, unknown>)[key];
    if (value === undefined || value === def) delete next[key];
    else next[key] = value;
    onChange(next);
  };
  return (
    <FilterSection
      title="Region, language & details"
      description="How catalogs and title pages read for this person."
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <BrowseSelect
          id={`${id}-region`}
          label="Region"
          description="Streaming services, release dates, age ratings and tonight's TV schedule."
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
      <BrowseSelect
        id={`${id}-cert`}
        label="Highest age rating"
        description="Titles rated higher (US ratings, matched per region where TMDB knows them) are left out of catalogs and search."
        options={CERT_OPTIONS}
        value={b.maxCertification ?? ""}
        onChange={(v) => {
          const cert = CERTIFICATIONS.find((c) => c === v);
          set("maxCertification", cert);
        }}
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
          keys.mdblist
            ? "Adds a line such as “IMDb 8.1 · RT 94%” to descriptions."
            : "Adds a line such as “IMDb 8.1 · RT 94%” to descriptions. Needs the MDBList key, which this instance lacks: only the IMDb rating shows."
        }
        checked={b.ratingsLine}
        onCheckedChange={(on) => set("ratingsLine", on)}
      />
    </FilterSection>
  );
}
