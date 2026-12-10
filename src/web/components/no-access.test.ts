import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { AdminOnlyNotice, AdminRouteGate, NoAccessScreen } from "./no-access.tsx";

describe("NoAccessScreen", () => {
  it("names the signed-in email, says to ask for an invite and links to sign-out", () => {
    const html = renderToStaticMarkup(createElement(NoAccessScreen, { email: "bob@example.com" }));
    expect(html).toContain("No access");
    expect(html).toContain("bob@example.com");
    expect(html).toMatch(/Ask the admin for an invite/);
    expect(html).toContain('href="/cdn-cgi/access/logout"');
    expect(html).toContain("Sign out");
  });

  it("still explains itself when the Worker sent no email", () => {
    const html = renderToStaticMarkup(createElement(NoAccessScreen, { email: null }));
    expect(html).toMatch(/hasn(?:'|&#x27;)t been invited/);
    expect(html).not.toContain("signed in as");
  });
});

describe("AdminOnlyNotice", () => {
  it("tells a user the page is for admins", () => {
    const html = renderToStaticMarkup(createElement(AdminOnlyNotice));
    expect(html).toContain("Admins only");
  });
});

describe("AdminRouteGate", () => {
  const page = createElement("p", null, "THE PAGE");
  const render = (admin: boolean, pathname: string) =>
    renderToStaticMarkup(createElement(AdminRouteGate, { admin, pathname, children: page }));

  it("shows a user the notice instead of an admin page, even deep inside it", () => {
    for (const path of ["/users", "/sources", "/instance", "/users/abc"]) {
      const html = render(false, path);
      expect(html, path).toContain("Admins only");
      expect(html, path).not.toContain("THE PAGE");
    }
  });

  it("lets a user open their own pages", () => {
    for (const path of ["/addons", "/addons/a1", "/templates", "/accounts", "/usersettings"]) {
      expect(render(false, path), path).toContain("THE PAGE");
    }
  });

  it("lets an admin open everything", () => {
    for (const path of ["/users", "/sources", "/instance", "/addons"]) {
      expect(render(true, path), path).toContain("THE PAGE");
    }
  });
});
