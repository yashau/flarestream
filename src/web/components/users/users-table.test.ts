import type { User } from "@shared/api.ts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { UsersTable } from "./users-table.tsx";

const user = (id: string, over: Partial<User> & { root?: boolean } = {}): User => ({
  id,
  email: `${id}@example.com`,
  nickname: "",
  role: "user",
  disabled: false,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  grants: [],
  counts: { addons: 2, templates: 1, accounts: 0 },
  ...over,
});

function render(users: User[], meId = "me") {
  return renderToStaticMarkup(
    createElement(UsersTable, { users, meId, onEdit: () => {}, onDelete: () => {} }),
  );
}

describe("UsersTable", () => {
  it("lists nickname, email, role, status and counts", () => {
    const html = render([user("bob", { nickname: "Bob", disabled: true })]);
    expect(html).toContain("Bob");
    expect(html).toContain("bob@example.com");
    expect(html).toContain("User");
    expect(html).toContain("Disabled");
    expect(html).toMatch(/>2<\/td>.*>1<\/td>.*>0<\/td>/);
    expect(html).toContain('aria-label="Remove Bob"');
  });

  it("offers no delete for yourself or the root admin, and marks the root as Owner", () => {
    const html = render([
      user("me", { role: "admin", nickname: "Me" }),
      user("root", { role: "admin", nickname: "Root", root: true }),
    ]);
    expect(html).toContain("You");
    expect(html).toContain("Owner");
    expect(html).not.toContain("Remove Me");
    expect(html).not.toContain("Remove Root");
    expect(html).toContain('aria-label="Edit Root"');
  });
});
