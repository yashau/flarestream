import { DEFAULT_FILTERS, filterProfileSchema, type FilterProfile } from "@shared/filters.ts";
import { FieldGroupApi, FormApi } from "@tanstack/react-form";
import { describe, expect, it } from "vite-plus/test";
import { FILTER_FIELDS } from "./filter-fields.ts";

describe("FILTER_FIELDS", () => {
  it("maps every filter key to itself", () => {
    // every profile key, including optional ones DEFAULT_FILTERS leaves out (e.g. sources)
    expect(Object.keys(FILTER_FIELDS).sort()).toEqual(
      Object.keys(filterProfileSchema.shape).sort(),
    );
    for (const [key, path] of Object.entries(FILTER_FIELDS)) expect(path).toBe(key);
  });

  it("lets a nested field group write through to the form's `filters` object", () => {
    const form = new FormApi({
      defaultValues: { name: "x", filters: DEFAULT_FILTERS as FilterProfile },
    });
    form.mount();
    const editor = new FieldGroupApi({ form, fields: "filters", defaultValues: DEFAULT_FILTERS });
    editor.mount();
    const section = new FieldGroupApi({
      form: editor,
      fields: FILTER_FIELDS,
      defaultValues: DEFAULT_FILTERS,
    });
    section.mount();

    expect(section.getFormFieldName("maxResults")).toBe("filters.maxResults");
    section.setFieldValue("maxResults", 7);
    expect(form.state.values.filters.maxResults).toBe(7);
    expect(form.state.values.name).toBe("x");
  });
});
