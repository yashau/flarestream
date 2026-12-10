import { PlusIcon, XIcon } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { RESOLUTION_LABELS } from "@/lib/filter-labels";
import {
  addableResolutions,
  addResolution,
  boundOf,
  removeResolution,
  setBound,
  sizedResolutions,
  type Bound,
  type SizeByResolution,
  type SizeKind,
} from "@/lib/resolution-sizes";
import { NumberInput } from "../number-input.tsx";

const INPUTS: { kind: SizeKind; bound: Bound; label: string }[] = [
  { kind: "movie", bound: "min", label: "Movie min" },
  { kind: "movie", bound: "max", label: "Movie max" },
  { kind: "episode", bound: "min", label: "Episode min" },
  { kind: "episode", bound: "max", label: "Episode max" },
];

interface ResolutionSizesProps {
  value: SizeByResolution | undefined;
  onChange: (value: SizeByResolution | undefined) => void;
  "aria-labelledby"?: string;
}

/** Size limits for chosen resolutions: one row per resolution, four optional bounds each. */
export function ResolutionSizes({ value, onChange, ...aria }: ResolutionSizesProps) {
  const id = useId();
  const rows = sizedResolutions(value);
  const addable = addableResolutions(value);
  return (
    <div className="flex flex-col gap-2">
      {rows.length > 0 && (
        <ul className="flex flex-col divide-y rounded-lg border" {...aria}>
          {rows.map((res) => (
            <li key={res} className="flex flex-col gap-2 p-3">
              <div className="flex items-start gap-2">
                <span className="min-w-0 flex-1 py-1 text-sm font-medium">
                  {RESOLUTION_LABELS[res]}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove the ${RESOLUTION_LABELS[res]} size limits`}
                  onClick={() => onChange(removeResolution(value, res))}
                >
                  <XIcon aria-hidden />
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {INPUTS.map(({ kind, bound, label }) => {
                  const inputId = `${id}-${res}-${kind}-${bound}`;
                  return (
                    <div key={inputId} className="flex min-w-0 flex-col gap-1.5">
                      <Label htmlFor={inputId} className="font-normal text-muted-foreground">
                        {label}
                      </Label>
                      <NumberInput
                        id={inputId}
                        nullable
                        suffix="GB"
                        placeholder="No limit"
                        value={boundOf(value, res, kind, bound)}
                        onValueChange={(gb) => onChange(setBound(value, res, kind, bound, gb))}
                      />
                    </div>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      )}
      {addable.length > 0 && (
        <div>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" variant="outline" size="sm" />}>
              <PlusIcon data-icon="inline-start" aria-hidden />
              Add a resolution
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {addable.map((res) => (
                <DropdownMenuItem key={res} onClick={() => onChange(addResolution(value, res))}>
                  {RESOLUTION_LABELS[res]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}
