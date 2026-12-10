import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Dialogs that can outgrow the viewport. The dialog's content root never scrolls itself: a
 * scrolling root needs a scrollbar gutter, and a gutter on the root narrows everything in it,
 * leaving empty strips at the sides and a footer band that stops short of the dialog's edges.
 * Instead the header and footer stay put and only the {@link DialogBody} between them scrolls.
 *
 *   <DialogContent className={cn(SCROLLING_DIALOG_CONTENT, "sm:max-w-lg")}>
 *     <DialogHeader>…</DialogHeader>
 *     <form className={DIALOG_FORM}>          (or no form: body and footer directly in the content)
 *       <DialogBody>…fields…</DialogBody>
 *       <DialogFooter>…</DialogFooter>
 *     </form>
 *   </DialogContent>
 */
export const SCROLLING_DIALOG_CONTENT = "flex max-h-[calc(100dvh-2rem)] flex-col";

/**
 * A form between the header and the footer: lets the body shrink (min-h-0), and keeps the
 * fields-to-footer spacing of a FieldGroup (gap-5).
 */
export const DIALOG_FORM = "flex min-h-0 flex-col gap-5";

/**
 * The scrolling middle of a dialog. It spans the dialog's full width (-mx-4), so its scrollbar
 * sits at the dialog's right edge, inside the content padding; the matching padding (and the
 * scrollbar gutter, on fine pointers) is set in styles.css. The 4 px of vertical padding keep
 * focus rings of the first and last controls from being clipped, and are cancelled by the
 * negative margin so the spacing around the body is unchanged.
 */
export function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-body"
      className={cn("-mx-4 -my-1 min-h-0 overflow-y-auto px-4 py-1", className)}
      {...props}
    />
  );
}
