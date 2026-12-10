/**
 * Release-name rules of a filter profile: regular expressions (require / exclude / prefer) and
 * release groups (prefer / exclude). Patterns are compiled once per profile object.
 */
import type { FilterProfile } from "@shared/filters.ts";
import { anyMatch, compilePatterns, firstMatch } from "@shared/regex-rules.ts";
import type { Candidate } from "../core/types.ts";

interface CompiledRules {
  require: RegExp[];
  exclude: RegExp[];
  prefer: RegExp[];
  excludeGroups: Set<string>;
  /** lower-cased group → rank score (first listed scores highest) */
  preferGroups: Map<string, number>;
}

const compiled = new WeakMap<FilterProfile, CompiledRules>();

function rulesOf(profile: FilterProfile): CompiledRules {
  const hit = compiled.get(profile);
  if (hit) return hit;
  const cs = profile.regexCaseSensitive === true;
  const prefer = profile.preferGroups ?? [];
  const rules: CompiledRules = {
    require: compilePatterns(profile.requireRegex, cs),
    exclude: compilePatterns(profile.excludeRegex, cs),
    prefer: compilePatterns(profile.preferRegex, cs),
    excludeGroups: new Set((profile.excludeGroups ?? []).map((g) => g.trim().toLowerCase())),
    preferGroups: new Map(
      prefer.map((g, i) => [g.trim().toLowerCase(), prefer.length - i] as const).reverse(),
    ),
  };
  compiled.set(profile, rules);
  return rules;
}

/** The names a pattern is tested against: the release title and the chosen file's name. */
export function releaseNames(c: Pick<Candidate, "result" | "file">): string[] {
  return c.file ? [c.result.title, c.file.name] : [c.result.title];
}

export type NameDropReason = "excluded-group" | "excluded-regex" | "missing-regex";

/** The first release-name rule that drops this candidate; null = kept. */
export function nameDropReason(
  c: Pick<Candidate, "result" | "file" | "parsed">,
  profile: FilterProfile,
): NameDropReason | null {
  const rules = rulesOf(profile);
  const group = c.parsed.group?.trim().toLowerCase();
  if (group && rules.excludeGroups.has(group)) return "excluded-group";
  const names = releaseNames(c);
  if (rules.exclude.length > 0 && anyMatch(rules.exclude, names)) return "excluded-regex";
  if (rules.require.length > 0 && !anyMatch(rules.require, names)) return "missing-regex";
  return null;
}

/** preferRegex: n for the first pattern … 1 for the last, 0 when none matches. */
export function regexScore(c: Pick<Candidate, "result" | "file">, profile: FilterProfile): number {
  const prefer = rulesOf(profile).prefer;
  const at = firstMatch(prefer, releaseNames(c));
  return at < 0 ? 0 : prefer.length - at;
}

/** preferGroups: n for the first group … 1 for the last, 0 for any other group. */
export function groupScore(c: Pick<Candidate, "parsed">, profile: FilterProfile): number {
  const group = c.parsed.group?.trim().toLowerCase();
  return group ? (rulesOf(profile).preferGroups.get(group) ?? 0) : 0;
}

/** Whether the profile has any preferred groups / patterns (for the automatic sort keys). */
export function hasPreferences(profile: FilterProfile): { group: boolean; regex: boolean } {
  const rules = rulesOf(profile);
  return { group: rules.preferGroups.size > 0, regex: rules.prefer.length > 0 };
}
