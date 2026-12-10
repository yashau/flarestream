import { describe, expect, it } from "vite-plus/test";
import {
  finishText,
  MAX_TEMPLATE_CHARS,
  parseTemplate,
  renderTemplate,
  type ParseResult,
} from "./stream-template.ts";

const FIELDS = new Set(["a", "b", "c", "size"]);
const parse = (src: string) => parseTemplate(src, FIELDS);
const render = (src: string, values: Record<string, string>) => {
  const r = parse(src);
  if (!r.ok) throw new Error(r.error);
  return renderTemplate(r.nodes, values);
};
const error = (r: ParseResult) => (r.ok ? null : r.error);

describe("stream templates: rendering", () => {
  it("fills fields; unknown values render empty", () => {
    expect(render("x {a} y {b}", { a: "1" })).toBe("x 1 y ");
  });

  it("shows {?f} parts only with a value and {!f} parts only without", () => {
    const src = "{?a}A={a}{/a}{!a}no a{/a}";
    expect(render(src, { a: "1" })).toBe("A=1");
    expect(render(src, { a: "" })).toBe("no a");
    expect(render(src, {})).toBe("no a");
  });

  it("joins the parts that have text with the separator", () => {
    const src = '{join:" • "}{a}{|}{b}{|}{?c}C {c}{/c}{|} {/join}';
    expect(render(src, { a: "1", b: "", c: "3" })).toBe("1 • C 3");
    expect(render(src, { b: "2" })).toBe("2");
    expect(render(src, {})).toBe("");
  });

  it("nests blocks and writes literal braces", () => {
    expect(render('{?a}{join:"-"}{a}{|}{b}{/join}{/a}', { a: "1", b: "2" })).toBe("1-2");
    expect(render("{{a}} {a}", { a: "1" })).toBe("{a} 1");
  });

  it("refuses broken or unsafe templates with a readable reason", () => {
    expect(error(parse("{nope}"))).toBe('Unknown field "nope"');
    expect(error(parse("{?a}x"))).toMatch(/never closed/);
    expect(error(parse("{?a}x{/b}"))).toMatch(/\{\/b\} found where \{\/a\} was expected/);
    expect(error(parse("x{/a}"))).toMatch(/closes nothing/);
    expect(error(parse("{a}{|}{b}"))).toMatch(/separates the parts of a \{join\} only/);
    expect(error(parse("{join}x{/join}"))).toMatch(/join:"separator"/);
    expect(error(parse('{join:"123456789"}x{/join}'))).toMatch(/at most 8/);
    expect(error(parse('{join:" "}x'))).toMatch(/never closed/);
    expect(error(parse("{a"))).toMatch(/Unclosed/);
    expect(error(parse("a}"))).toMatch(/Unexpected "\}"/);
    expect(error(parse("<b>{a}</b>"))).toMatch(/Plain text only/);
    expect(error(parse("a\u0007b"))).toMatch(/control character/);
    expect(error(parse("x".repeat(MAX_TEMPLATE_CHARS + 1)))).toMatch(/Too long/);
    expect(error(parse("{?a}".repeat(7) + "{/a}".repeat(7)))).toMatch(/nested more than 6/);
    expect(error(parse("{?a}".repeat(6) + "{/a}".repeat(6)))).toBeNull();
  });
});

describe("finishText", () => {
  it("drops blank lines and control characters, and caps lines and length", () => {
    expect(finishText("a\n\n  \nb\u0007c\r\nd", 10, 100)).toBe("a\nbc\nd");
    expect(finishText("1\n2\n3\n4", 2, 100)).toBe("1\n2");
    expect(finishText("abcdef", 10, 4)).toBe("abc…");
  });
});
