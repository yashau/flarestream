/**
 * The "test against sample names" helper of the Release names section: what the profile's
 * pattern and group rules make of each name. Runs the Worker's own rule code in the browser.
 */
import type { FilterProfile } from "@shared/filters.ts";
import type { Candidate } from "../../worker/core/types.ts";
import {
  groupScore,
  nameDropReason,
  regexScore,
  type NameDropReason,
} from "../../worker/engine/name-rules.ts";
import { parseRelease } from "../../worker/engine/title.ts";

export interface NameCheck {
  name: string;
  /** release group as parsed from the name (null = none found) */
  group: string | null;
  /** the rule that hides it; null = kept */
  dropped: NameDropReason | null;
  /** 1-based position in preferRegex of the first matching pattern; null = none */
  pattern: number | null;
  /** 1-based position in preferGroups; null = not a preferred group */
  preferredGroup: number | null;
}

export const NAME_DROP_LABEL: Record<NameDropReason, string> = {
  "excluded-group": "Hidden: excluded group",
  "excluded-regex": "Hidden: matches an excluded pattern",
  "missing-regex": "Hidden: matches no required pattern",
};

export const DEFAULT_TEST_NAMES = [
  "Example.Movie.2023.2160p.UHD.BluRay.REMUX.DV.HDR10.TrueHD.Atmos.7.1-FraMeSToR",
  "Example.Movie.2023.1080p.WEB-DL.DDP5.1.H.264-FLUX",
  "Example.Movie.2023.1080p.HC.WEBRip.x264.AAC-EVO",
  "[SubsPlease] Example Show - 05 (1080p) [ABCD1234].mkv",
].join("\n");

function asCandidate(name: string): Pick<Candidate, "result" | "file" | "parsed"> {
  return {
    parsed: parseRelease(name),
    result: {
      infoHash: null,
      title: name,
      sizeBytes: null,
      seeders: null,
      origin: "",
      magnet: null,
      downloadUrl: null,
    },
  };
}

/** One check per non-empty line of `text`. */
export function checkNames(text: string, profile: FilterProfile): NameCheck[] {
  const prefer = profile.preferRegex?.length ?? 0;
  const groups = profile.preferGroups?.length ?? 0;
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((name) => {
      const c = asCandidate(name);
      const p = regexScore(c, profile);
      const g = groupScore(c, profile);
      return {
        name,
        group: c.parsed.group,
        dropped: nameDropReason(c, profile),
        pattern: p > 0 ? prefer - p + 1 : null,
        preferredGroup: g > 0 ? groups - g + 1 : null,
      };
    });
}
