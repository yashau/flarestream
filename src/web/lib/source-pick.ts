/** Choosing which sources a filter profile searches (FilterProfile.sources). Pure. */
import { SOURCE_KIND_INFO, type Source } from "@shared/sources.ts";

export interface PickRow {
  id: string;
  name: string;
  detail: string;
  checked: boolean;
  /** picked earlier, but the source no longer exists */
  missing: boolean;
  /** built in: always searched, whatever the selection (shown ticked, can't be unticked) */
  locked: boolean;
}

const byPosition = (sources: readonly Source[]) =>
  [...sources].sort((a, b) => a.position - b.position);

/** Switching from "all sources" to a list: start with what "all" meant, so results don't change. */
export function startPicking(sources: readonly Source[]): string[] {
  return byPosition(sources)
    .filter((s) => s.enabled)
    .map((s) => s.id);
}

export function pickRows(sources: readonly Source[], picked: readonly string[]): PickRow[] {
  const chosen = new Set(picked);
  const rows: PickRow[] = byPosition(sources).map((s) => {
    const kind = SOURCE_KIND_INFO[s.kind]?.label ?? s.kind;
    const locked = s.origin === "builtin";
    return {
      id: s.id,
      name: s.name,
      detail: locked
        ? "Built in · always searched"
        : s.enabled
          ? kind
          : `${kind} · off on the Sources page`,
      checked: locked || chosen.has(s.id),
      missing: false,
      locked,
    };
  });
  const known = new Set(sources.map((s) => s.id));
  for (const id of picked) {
    if (!known.has(id))
      rows.push({
        id,
        name: "Deleted source",
        detail: "No longer on the Sources page; untick to drop it",
        checked: true,
        missing: true,
        locked: false,
      });
  }
  return rows;
}

/** Add or remove one id; the result follows `order` (the list's order), unknown ids last. */
export function togglePicked(
  picked: readonly string[],
  id: string,
  on: boolean,
  order: readonly string[],
): string[] {
  const next = new Set(picked);
  if (on) next.add(id);
  else next.delete(id);
  const rank = (x: string) => {
    const i = order.indexOf(x);
    return i === -1 ? order.length : i;
  };
  return [...next].sort((a, b) => rank(a) - rank(b));
}
