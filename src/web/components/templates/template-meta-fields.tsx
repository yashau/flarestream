import { useId } from "react";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { visibleErrors, withFieldGroup } from "@/lib/form";

/** Name + description of a template, shared by the template editor and "Save as template". */
export const TemplateMetaFields = withFieldGroup({
  defaultValues: { name: "", description: "" },
  render: function TemplateMetaFields({ group }) {
    const id = useId();
    return (
      <>
        <group.Field name="name">
          {(field) => {
            const errors = visibleErrors(field.state.meta);
            return (
              <Field data-invalid={errors.length > 0}>
                <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
                <Input
                  id={`${id}-name`}
                  autoComplete="off"
                  placeholder="e.g. Living-room TV (no DV)"
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  aria-invalid={errors.length > 0}
                />
                <FieldError errors={errors} />
              </Field>
            );
          }}
        </group.Field>
        <group.Field name="description">
          {(field) => {
            const errors = visibleErrors(field.state.meta);
            return (
              <Field data-invalid={errors.length > 0}>
                <FieldLabel htmlFor={`${id}-desc`}>Description</FieldLabel>
                <Textarea
                  id={`${id}-desc`}
                  rows={2}
                  placeholder="Who or what screen this is for"
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  aria-invalid={errors.length > 0}
                />
                <FieldError errors={errors} />
              </Field>
            );
          }}
        </group.Field>
      </>
    );
  },
});
