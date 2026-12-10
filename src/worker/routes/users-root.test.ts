/**
 * The root admin (the bootstrap user): no other admin may delete, disable, demote or rename
 * it (409 root_protected); the root may change its own nickname; the API marks it `root`.
 */
import { describe, expect, it } from "vite-plus/test";
import { ROOT_PROTECTED_CODE, type ApiError, type User } from "@shared/api.ts";
import { BOOTSTRAP_USER_ID } from "../db/user-store.ts";
import { ADMIN, must, seedUser, world, type Who } from "./test-users.ts";

const CAROL = "carol@example.com";

async function setup() {
  const h = await world();
  // a second, ordinary admin
  await seedUser(h.repo, "u-c", CAROL, "admin");
  const patch = (who: Who, body: unknown) =>
    h.as(who, `/api/users/${BOOTSTRAP_USER_ID}`, h.json("PATCH", body));
  const root = () => must(h.repo.users.get(BOOTSTRAP_USER_ID));
  return { h, patch, root };
}

async function expectRootProtected(res: Response, what: string) {
  expect(res.status).toBe(409);
  const body = (await res.json()) as ApiError;
  expect(body.code).toBe(ROOT_PROTECTED_CODE);
  expect(body.error).toBe(`the root admin cannot be ${what}`);
}

describe("root admin", () => {
  it("is marked root in the users list; nobody else is", async () => {
    const { h } = await setup();
    const users = (await (await h.as(ADMIN, "/api/users")).json()) as User[];
    expect(users.map((u) => [u.id, u.root])).toEqual([
      [BOOTSTRAP_USER_ID, true],
      ["u-a", false],
      ["u-b", false],
      ["u-c", false],
    ]);
  });

  it("cannot be deleted by another admin", async () => {
    const { h } = await setup();
    const res = await h.as(CAROL, `/api/users/${BOOTSTRAP_USER_ID}`, { method: "DELETE" });
    await expectRootProtected(res, "deleted");
    expect(h.repo.users.has(BOOTSTRAP_USER_ID)).toBe(true);
  });

  it("cannot be disabled by another admin", async () => {
    const { patch, root } = await setup();
    await expectRootProtected(await patch(CAROL, { disabled: true }), "disabled");
    expect(root().disabled).toBe(false);
  });

  it("cannot be demoted by another admin", async () => {
    const { patch, root } = await setup();
    await expectRootProtected(await patch(CAROL, { role: "user" }), "demoted");
    expect(root().role).toBe("admin");
  });

  it("cannot be renamed by another admin", async () => {
    const { patch, root } = await setup();
    const before = root().nickname;
    const res = await patch(CAROL, { nickname: "Not the owner" });
    await expectRootProtected(res, "renamed by another admin");
    expect(root().nickname).toBe(before);
  });

  it("cannot demote or disable itself either", async () => {
    const { patch, root } = await setup();
    await expectRootProtected(await patch(ADMIN, { role: "user" }), "demoted");
    await expectRootProtected(await patch(ADMIN, { disabled: true }), "disabled");
    expect(root()).toMatchObject({ role: "admin", disabled: false });
  });

  it("may change its own nickname", async () => {
    const { patch, root } = await setup();
    const res = await patch(ADMIN, { nickname: "Owner" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as User).root).toBe(true);
    expect(root().nickname).toBe("Owner");
    // a form sending the unchanged role and state along is fine too
    const same = await patch(ADMIN, { nickname: "Owner 2", role: "admin", disabled: false });
    expect(same.status).toBe(200);
  });
});
