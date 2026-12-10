/** Editing helpers for FilterProfile.sizeByResolution. Pure; never mutate the input. */
import { RESOLUTIONS, type FilterProfile, type Resolution } from "@shared/filters.ts";

export type SizeByResolution = NonNullable<FilterProfile["sizeByResolution"]>;
export type SizeKind = "movie" | "episode";
export type Bound = "min" | "max";

/** Resolutions a limit can be set for (unknown resolution has no meaningful size). */
export const SIZED_RESOLUTIONS = RESOLUTIONS.filter((r) => r !== "unknown");

/** Resolutions with an entry, in RESOLUTIONS order (best first). */
export function sizedResolutions(value: SizeByResolution | undefined): Resolution[] {
  return SIZED_RESOLUTIONS.filter((r) => value?.[r] !== undefined);
}

/** Resolutions that can still be added. */
export function addableResolutions(value: SizeByResolution | undefined): Resolution[] {
  return SIZED_RESOLUTIONS.filter((r) => value?.[r] === undefined);
}

/** Adds an empty (unbounded) entry for a resolution, so its inputs show. */
export function addResolution(
  value: SizeByResolution | undefined,
  res: Resolution,
): SizeByResolution {
  if (value?.[res]) return { ...value };
  return {
    ...value,
    [res]: { movie: { min: null, max: null }, episode: { min: null, max: null } },
  };
}

/** Removes a resolution's entry; undefined when none are left (the field stays absent). */
export function removeResolution(
  value: SizeByResolution | undefined,
  res: Resolution,
): SizeByResolution | undefined {
  const next = { ...value };
  delete next[res];
  return Object.keys(next).length > 0 ? next : undefined;
}

/** Sets one bound of one resolution (null = unbounded). */
export function setBound(
  value: SizeByResolution | undefined,
  res: Resolution,
  kind: SizeKind,
  bound: Bound,
  gb: number | null,
): SizeByResolution {
  const entry = value?.[res] ?? {};
  const range = entry[kind] ?? { min: null, max: null };
  return { ...value, [res]: { ...entry, [kind]: { ...range, [bound]: gb } } };
}

/** The current bound (null = unbounded). */
export function boundOf(
  value: SizeByResolution | undefined,
  res: Resolution,
  kind: SizeKind,
  bound: Bound,
): number | null {
  return value?.[res]?.[kind]?.[bound] ?? null;
}
