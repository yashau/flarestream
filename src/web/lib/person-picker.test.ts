import type { User } from "@shared/api.ts";
import { describe, expect, it } from "vite-plus/test";
import {
  EVERYONE,
  matchesPerson,
  pickedPersonId,
  personPickerOptions,
  type PersonOption,
} from "./person-picker.ts";

const user = (id: string, nickname: string, email: string | null = `${id}@example.com`): User => ({
  id,
  email,
  nickname,
  role: "user",
  disabled: false,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  grants: [],
  counts: { addons: 0, templates: 0, accounts: 0 },
});

const people = [
  user("zed", "Zed"),
  user("amy", "Amy", "amy.writes@example.com"),
  user("sam", ""),
  user("bootstrap", "", null),
];

const search = (options: PersonOption[], query: string) =>
  options.filter((o) => matchesPerson(o, query)).map((o) => o.label);

describe("personPickerOptions", () => {
  it("puts Everyone first for a filter, then people by label with their email", () => {
    expect(personPickerOptions(people, { allowEveryone: true, value: "" })).toEqual([
      { value: "", label: "Everyone", detail: null },
      { value: "amy", label: "Amy", detail: "amy.writes@example.com" },
      { value: "bootstrap", label: "bootstrap", detail: null },
      // no nickname: the email is the label, not repeated as the secondary text
      { value: "sam", label: "sam@example.com", detail: null },
      { value: "zed", label: "Zed", detail: "zed@example.com" },
    ]);
  });

  it("offers no Everyone when picking one person", () => {
    const options = personPickerOptions(people, { allowEveryone: false, value: "amy" });
    expect(options.map((o) => o.value)).toEqual(["amy", "bootstrap", "sam", "zed"]);
  });

  it("keeps the current value as a placeholder row while the list loads", () => {
    expect(personPickerOptions([], { allowEveryone: false, value: "amy" })).toEqual([
      { value: "amy", label: "…", detail: null },
    ]);
    expect(personPickerOptions([], { allowEveryone: true, value: "" })).toEqual([EVERYONE]);
  });
});

describe("matchesPerson (search)", () => {
  const options = personPickerOptions(people, { allowEveryone: true, value: "" });

  it("shows everyone, Everyone first, for an empty or blank query", () => {
    expect(search(options, "")).toEqual(options.map((o) => o.label));
    expect(search(options, "   ")[0]).toBe("Everyone");
  });

  it("finds people by nickname, case-insensitively", () => {
    expect(search(options, "ZE")).toEqual(["Zed"]);
  });

  it("finds people by email too, not just the label", () => {
    expect(search(options, "writes")).toEqual(["Amy"]);
    expect(search(options, "zed@")).toEqual(["Zed"]);
  });

  it("matches Everyone only by its own name", () => {
    expect(search(options, "every")).toEqual(["Everyone"]);
    expect(search(options, "amy")).not.toContain("Everyone");
  });

  it("finds no one for a query nobody matches", () => {
    expect(search(options, "nobody-here")).toEqual([]);
  });
});

describe("pickedPersonId", () => {
  it("reports the picked user id, and '' for Everyone", () => {
    expect(pickedPersonId({ value: "amy", label: "Amy", detail: null })).toBe("amy");
    expect(pickedPersonId(EVERYONE)).toBe("");
  });

  it("reports nothing when the selection is cleared", () => {
    expect(pickedPersonId(null)).toBeNull();
  });
});
