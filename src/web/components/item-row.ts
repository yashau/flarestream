/**
 * Layout for list cards (`Item`) whose title shares its line with controls (Sources, Debrid
 * accounts). Children in order: title, optional `ITEM_ROW_SLOT`s (a switch), `ItemActions`,
 * `ItemContent` (badges, description), optional `ItemFooter`.
 *
 * Every piece of the first line is 28 px tall (the `sm` button height) and top-aligned, so the
 * title's first line, a switch and the buttons share one centre line even when the title wraps.
 * From `md` the actions end the title line, so every card's actions end at the same right edge;
 * below `md` they move under the content on a line of their own (they may wrap there).
 */
export const ITEM_ROW = "items-start gap-x-2 gap-y-1.5";
/** 19.25 px text line + 2 × 4 px = the 28 px line of the buttons beside it. */
export const ITEM_ROW_TITLE = "min-w-0 flex-1 py-1 break-words";
/** Centres a control shorter than a button (a switch) on the 28 px title line. */
export const ITEM_ROW_SLOT = "flex h-7 shrink-0 items-center";
/** Below `md`: own line under the content (`mt-1`: the card's other blocks are 10 px apart). */
export const ITEM_ROW_ACTIONS =
  "order-1 mt-1 basis-full flex-wrap md:order-none md:mt-0 md:basis-auto";
export const ITEM_ROW_FOOTER = "order-2 mt-1";
