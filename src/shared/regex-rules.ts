/**
 * Safety checks for the user-written release-name patterns in a filter profile
 * (requireRegex / excludeRegex / preferRegex). Shared by the schema (validated on save, so the
 * Worker never stores a bad pattern) and the editor (explains a rejected pattern as it is typed).
 *
 * Workers cannot interrupt a running regular expression, and their clocks stand still while
 * code runs, so a time budget can't be enforced at run time. Patterns are bounded statically
 * instead: length, no backreferences, no repeated group that itself repeats or alternates
 * (the shape behind catastrophic backtracking, e.g. `(a+)+`, `(a|ab)*`), a small number of
 * unbounded quantifiers, and the engine tests at most RELEASE_NAME_MAX_CHARS of a name.
 */

export const MAX_PATTERN_LENGTH = 200;
export const MAX_PATTERNS = 30;
/** `*`, `+` and `{n,}` per pattern; three keeps the worst case polynomial and small */
export const MAX_UNBOUNDED_QUANTIFIERS = 3;
/** names are cut to this length before patterns run (release names are far shorter) */
export const RELEASE_NAME_MAX_CHARS = 300;

/** Index just past a character class starting at `i` (`[`), or -1 when it never closes. */
function skipClass(src: string, i: number): number {
  let j = i + 1;
  if (src[j] === "^") j++;
  if (src[j] === "]") j++;
  for (; j < src.length; j++) {
    if (src[j] === "\\") j++;
    else if (src[j] === "]") return j + 1;
  }
  return -1;
}

/** Length of the quantifier at `i` and whether it repeats (more than once); 0 = none. */
function quantifierAt(
  src: string,
  i: number,
): { length: number; repeats: boolean; unbounded: boolean } {
  const c = src[i];
  if (c === "*" || c === "+") return { length: 1, repeats: true, unbounded: true };
  if (c === "?") return { length: 1, repeats: false, unbounded: false };
  if (c === "{") {
    const m = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(i));
    if (m) {
      const min = Number(m[1]);
      const max = m[2] === undefined ? min : m[3] === "" ? Infinity : Number(m[3]);
      return { length: m[0].length, repeats: max > 1, unbounded: max === Infinity };
    }
  }
  return { length: 0, repeats: false, unbounded: false };
}

/** Length of a group's opening (`(`, `(?:`, `(?=`, `(?<name>`, …) at `i`. */
function groupOpenLength(src: string, i: number): number {
  if (src[i + 1] !== "?") return 1;
  const m = /^\(\?(?::|=|!|<=|<!|<[A-Za-z_$][\w$]*>)/.exec(src.slice(i));
  return m ? m[0].length : 1;
}

/** Why a pattern is not accepted; null when it is fine. */
export function patternProblem(source: string): string | null {
  if (source.trim() === "") return "Empty pattern";
  if (source.length > MAX_PATTERN_LENGTH) {
    return `Longer than ${MAX_PATTERN_LENGTH} characters`;
  }
  try {
    new RegExp(source, "i");
  } catch {
    return "Not a valid regular expression";
  }
  // a group's "risky" flag: it contains a quantifier or an alternation
  const stack: boolean[] = [false];
  let unbounded = 0;
  for (let i = 0; i < source.length;) {
    const c = source[i];
    if (c === "\\") {
      if (/[1-9k]/.test(source[i + 1] ?? "")) return "Backreferences aren't allowed";
      i += 2;
      continue;
    }
    if (c === "[") {
      const end = skipClass(source, i);
      i = end < 0 ? source.length : end;
      continue;
    }
    if (c === "(") {
      stack.push(false);
      i += groupOpenLength(source, i);
      continue;
    }
    if (c === ")") {
      const risky = stack.pop() ?? false;
      const q = quantifierAt(source, i + 1);
      if (q.repeats && risky) {
        return "A repeated group may not itself repeat or offer alternatives, e.g. (a+)+ or (a|b)*";
      }
      if (q.unbounded) unbounded++;
      if (stack.length === 0) stack.push(false);
      const top = stack.length - 1;
      stack[top] = (stack[top] ?? false) || risky || q.length > 0;
      i += 1 + q.length + (q.length > 0 && source[i + 1 + q.length] === "?" ? 1 : 0);
      continue;
    }
    if (c === "|") {
      stack[stack.length - 1] = true;
      i++;
      continue;
    }
    const q = quantifierAt(source, i);
    if (q.length > 0) {
      if (q.unbounded) unbounded++;
      stack[stack.length - 1] = true;
      // a lazy / possessive marker after the quantifier
      i += q.length + (source[i + q.length] === "?" ? 1 : 0);
      continue;
    }
    i++;
  }
  if (unbounded > MAX_UNBOUNDED_QUANTIFIERS) {
    return `At most ${MAX_UNBOUNDED_QUANTIFIERS} of *, + or {n,} per pattern`;
  }
  return null;
}

/**
 * Compiles patterns for matching (invalid ones are skipped, so a stored profile can never
 * break a search). Case-insensitive unless `caseSensitive`.
 */
export function compilePatterns(
  patterns: readonly string[] | undefined,
  caseSensitive = false,
): RegExp[] {
  const out: RegExp[] = [];
  for (const p of patterns ?? []) {
    if (patternProblem(p) !== null) continue;
    out.push(new RegExp(p, caseSensitive ? "" : "i"));
  }
  return out;
}

/** True when any pattern matches any of the names (each cut to RELEASE_NAME_MAX_CHARS). */
export function anyMatch(patterns: readonly RegExp[], names: readonly string[]): boolean {
  return patterns.some((re) => names.some((n) => re.test(n.slice(0, RELEASE_NAME_MAX_CHARS))));
}

/** Index of the first pattern that matches any of the names; -1 = none. */
export function firstMatch(patterns: readonly RegExp[], names: readonly string[]): number {
  return patterns.findIndex((re) => names.some((n) => re.test(n.slice(0, RELEASE_NAME_MAX_CHARS))));
}
