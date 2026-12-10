import { DEBRID_PROVIDERS, DEFAULT_DEBRID_PROVIDER, type DebridProviderId } from "@shared/api.ts";
import type { FilterProfile } from "@shared/filters.ts";
import { EyeOffIcon, PlusIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  DEFAULT_SAMPLES,
  DROP_REASON_LABEL,
  PREVIEW_ORIGINALS,
  previewSamples,
  type PreviewOriginal,
  type PreviewOutcome,
  type PreviewType,
  type SampleCache,
  type SampleRelease,
} from "@/lib/format-preview";
import { PROVIDER_LABELS } from "@/lib/providers";
import { NumberInput } from "../number-input.tsx";
import { SwitchRow } from "../switch-row.tsx";
import { FilterSection } from "./filter-section.tsx";

const CACHE_ITEMS: { value: SampleCache; label: string }[] = [
  { value: "cached", label: "Cached" },
  { value: "uncached", label: "Not cached" },
  { value: "unknown", label: "Unknown" },
];

let nextId = 0;
const withIds = (type: PreviewType): SampleRelease[] =>
  DEFAULT_SAMPLES[type].map((s) => ({ ...s, id: `s${(nextId += 1)}` }));

/** Sample releases rendered as the stream entries this profile would show, live. */
export function FormatPreview({
  profile,
  addonName = "FlareStream",
}: {
  profile: FilterProfile;
  addonName?: string;
}) {
  const id = useId();
  const [type, setType] = useState<PreviewType>("movie");
  const [original, setOriginal] = useState<PreviewOriginal>("en");
  const [samples, setSamples] = useState(() => ({
    movie: withIds("movie"),
    series: withIds("series"),
  }));
  const list = samples[type];
  const [unreleased, setUnreleased] = useState(false);
  const [debrid, setDebrid] = useState<DebridProviderId>(DEFAULT_DEBRID_PROVIDER);
  const outcomes = useMemo(
    () => previewSamples(list, profile, type, addonName, original, unreleased, debrid),
    [list, profile, type, addonName, original, unreleased, debrid],
  );
  const shownCount = outcomes.filter((o) => o.kind === "shown").length;

  const update = (sid: string, patch: Partial<SampleRelease>) =>
    setSamples((all) => ({
      ...all,
      [type]: all[type].map((s) => (s.id === sid ? { ...s, ...patch } : s)),
    }));

  return (
    <FilterSection
      title="Preview"
      description="Sample releases as this person would see them in Stremio or Nuvio. Edit the names to try your own."
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup
          variant="outline"
          value={[type]}
          onValueChange={(next: string[]) => {
            if (next[0] === "movie" || next[0] === "series") setType(next[0]);
          }}
          aria-label="Preview as"
        >
          <ToggleGroupItem value="movie">Movie</ToggleGroupItem>
          <ToggleGroupItem value="series">Episode</ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup
          variant="outline"
          value={[debrid]}
          onValueChange={(next: string[]) => {
            const provider = DEBRID_PROVIDERS.find((p) => p === next[0]);
            if (provider) setDebrid(provider);
          }}
          aria-label="Debrid service"
        >
          {DEBRID_PROVIDERS.map((p) => (
            <ToggleGroupItem key={p} value={p}>
              {PROVIDER_LABELS[p]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {shownCount} of {list.length} shown
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-original`} className="text-sm text-muted-foreground">
          Title's original language
        </label>
        <Select
          items={PREVIEW_ORIGINALS}
          value={original}
          onValueChange={(next) => {
            const item = PREVIEW_ORIGINALS.find((o) => o.value === next);
            if (item) setOriginal(item.value);
          }}
        >
          <SelectTrigger id={`${id}-original`} className="w-full sm:w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {PREVIEW_ORIGINALS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {profile.hideUnreleased && (
        <SwitchRow
          id={`${id}-unreleased`}
          title="Title not out yet"
          description={
            type === "movie"
              ? "Preview a movie whose digital release is still to come."
              : "Preview an episode that hasn't aired."
          }
          checked={unreleased}
          onCheckedChange={setUnreleased}
        />
      )}
      <ul className="flex flex-col gap-3">
        {list.map((sample, index) => {
          const outcome = outcomes[index];
          return (
            <li key={sample.id} className="flex flex-col gap-3 rounded-lg border p-3">
              {outcome && <Outcome outcome={outcome} />}
              <div className="flex items-start gap-2">
                <Input
                  aria-label={`Release name ${index + 1}`}
                  className="min-w-0 flex-1 font-mono text-base sm:text-xs"
                  autoComplete="off"
                  spellCheck={false}
                  value={sample.name}
                  onChange={(e) => update(sample.id, { name: e.target.value })}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove sample ${index + 1}`}
                  onClick={() =>
                    setSamples((all) => ({
                      ...all,
                      [type]: all[type].filter((s) => s.id !== sample.id),
                    }))
                  }
                >
                  <XIcon aria-hidden />
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <NumberInput
                  aria-label={`Size ${index + 1}`}
                  nullable
                  suffix="GB"
                  placeholder="Size"
                  value={sample.sizeGb}
                  onValueChange={(sizeGb) => update(sample.id, { sizeGb })}
                />
                <NumberInput
                  aria-label={`Seeders ${index + 1}`}
                  nullable
                  inputMode="numeric"
                  suffix="seeds"
                  placeholder="Seeders"
                  value={sample.seeders}
                  onValueChange={(seeders) => update(sample.id, { seeders })}
                />
                <Select
                  items={CACHE_ITEMS}
                  value={sample.cache}
                  onValueChange={(cache) => {
                    const item = CACHE_ITEMS.find((c) => c.value === cache);
                    if (item) update(sample.id, { cache: item.value });
                  }}
                >
                  <SelectTrigger
                    id={`${id}-cache-${sample.id}`}
                    className="col-span-2 w-full sm:col-span-1"
                    aria-label={`Cache status ${index + 1}`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    {CACHE_ITEMS.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            setSamples((all) => ({
              ...all,
              [type]: [
                ...all[type],
                { id: `s${(nextId += 1)}`, name: "", sizeGb: null, seeders: null, cache: "cached" },
              ],
            }))
          }
        >
          <PlusIcon data-icon="inline-start" aria-hidden />
          Add sample
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setSamples((all) => ({ ...all, [type]: withIds(type) }))}
        >
          <RotateCcwIcon data-icon="inline-start" aria-hidden />
          Reset samples
        </Button>
      </div>
    </FilterSection>
  );
}

/** A stream entry roughly as Stremio lays it out: name column on the left, details right. */
function Outcome({ outcome }: { outcome: PreviewOutcome }) {
  if (outcome.kind !== "shown") {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <EyeOffIcon className="size-4 shrink-0" aria-hidden />
        <span>
          Hidden:{" "}
          {outcome.kind === "dropped"
            ? DROP_REASON_LABEL[outcome.reason]
            : "over the result limits (max results / per resolution)"}
        </span>
      </div>
    );
  }
  return (
    <div className="flex gap-3 rounded-md bg-muted/60 p-3 text-xs">
      <div className="flex w-28 shrink-0 flex-col gap-1">
        <Badge variant="secondary" className="w-fit">
          #{outcome.position}
        </Badge>
        <span className="font-semibold whitespace-pre-line">{outcome.name}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="whitespace-pre-line [overflow-wrap:anywhere]">{outcome.description}</p>
        {outcome.ruleNote && <p className="text-muted-foreground">{outcome.ruleNote}</p>}
      </div>
    </div>
  );
}
