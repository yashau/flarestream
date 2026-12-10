/** The person picker (filter by person, "for whom" on New addon): options and search. Pure. */
import { userLabel, type User } from "@shared/api.ts";

/** One row of the picker. `value` is a user id; "" = everyone. */
export interface PersonOption {
  value: string;
  /** the nickname, else the email (userLabel) */
  label: string;
  /** secondary text: the email, when the label is a nickname; else null */
  detail: string | null;
}

export const EVERYONE: PersonOption = { value: "", label: "Everyone", detail: null };
/** Shown for the current value while the people list loads. */
const LOADING_LABEL = "…";

/**
 * The picker's rows: "Everyone" first when it is a filter, then people by label. A value not
 * in the list yet (still loading) keeps a placeholder row, so the trigger never goes blank.
 */
export function personPickerOptions(
  users: readonly User[],
  opts: { allowEveryone: boolean; value: string },
): PersonOption[] {
  const people = users
    .map((u): PersonOption => {
      const label = userLabel(u);
      return { value: u.id, label, detail: u.email !== null && u.email !== label ? u.email : null };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  const options = opts.allowEveryone ? [EVERYONE, ...people] : people;
  if (!options.some((o) => o.value === opts.value)) {
    options.push({ value: opts.value, label: LOADING_LABEL, detail: null });
  }
  return options;
}

/** Search: case-insensitive substring of the nickname/label or the email. */
export function matchesPerson(option: PersonOption, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === "") return true;
  return [option.label, option.detail ?? ""].some((text) => text.toLowerCase().includes(q));
}

/** The user id to report for a picked row; null when the selection was cleared. */
export function pickedPersonId(option: PersonOption | null): string | null {
  return option === null ? null : option.value;
}
