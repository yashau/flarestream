/**
 * What the UI calls an addon's fields and table columns. The API field `recipient` is shown as
 * "Name" (each addon now belongs to a person, its owner, shown as "Person" to admins). Pure.
 */
export const ADDON_LABELS = {
  recipient: "Name",
  recipientHelp: "What you call this addon, e.g. a person or a TV. Only you see this.",
  person: "Person",
  account: "Account",
  status: "Status",
  lastSeen: "Last seen",
} as const;

export type AddonColumn = "recipient" | "person" | "account" | "status" | "lastSeen";

/** The text columns of the addons table, in order; "person" only for admins. */
export function addonColumns(showPerson: boolean): AddonColumn[] {
  return showPerson
    ? ["recipient", "person", "account", "status", "lastSeen"]
    : ["recipient", "account", "status", "lastSeen"];
}

/** Badge text for an addon whose owner may no longer use its debrid account. */
export const NO_USABLE_ACCOUNT = "No usable debrid account";
