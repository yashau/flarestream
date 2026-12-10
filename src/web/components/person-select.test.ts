import type { User } from "@shared/api.ts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { usersQuery } from "../lib/users-api.ts";
import { PersonSelect } from "./person-select.tsx";

const amy: User = {
  id: "amy",
  email: "amy@example.com",
  nickname: "Amy",
  role: "user",
  disabled: false,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  grants: [],
  counts: { addons: 0, templates: 0, accounts: 0 },
};

function render(props: { value: string; allowEveryone?: boolean }): string {
  const client = new QueryClient();
  client.setQueryData(usersQuery.queryKey, [amy]);
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(PersonSelect, {
        ...props,
        onChange: () => {},
        "aria-label": "Filter by person",
      }),
    ),
  );
}

describe("PersonSelect", () => {
  it("is a combobox trigger showing Everyone when the filter is unset", () => {
    const html = render({ value: "", allowEveryone: true });
    expect(html).toContain('aria-label="Filter by person"');
    expect(html).toMatch(/aria-haspopup="(listbox|dialog)"/);
    expect(html).toContain("Everyone");
  });

  it("shows the picked person's nickname in the trigger", () => {
    const html = render({ value: "amy" });
    expect(html).toContain("Amy");
    expect(html).not.toContain("Everyone");
  });
});
