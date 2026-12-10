/** App-wide TanStack Form hooks (createFormHook), so field groups can be shared between forms. */
import { createFormHook, createFormHookContexts } from "@tanstack/react-form";

export const { fieldContext, formContext, useFieldContext, useFormContext } =
  createFormHookContexts();

export const { useAppForm, withFieldGroup, withForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: {},
  formComponents: {},
});

interface MetaLike {
  isTouched: boolean;
  errors: unknown[];
}

/** Errors worth showing: only after the user touched the field (submit touches every field). */
export function visibleErrors(meta: MetaLike): { message?: string }[] {
  if (!meta.isTouched) return [];
  return meta.errors.flatMap((e) => {
    if (typeof e === "string") return [{ message: e }];
    if (typeof e === "object" && e !== null && "message" in e) {
      const message = (e as { message: unknown }).message;
      return typeof message === "string" ? [{ message }] : [];
    }
    return [];
  });
}
