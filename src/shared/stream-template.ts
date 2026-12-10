/**
 * Stream text templates: a tiny, safe template language for the stream name and
 * description. Shared by the Worker (rendering) and the admin UI (validation, preview).
 *
 *   {field}                       the field's text ("" when unknown)
 *   {?field}...{/field}           the inside only when the field has text
 *   {!field}...{/field}           the inside only when the field is empty
 *   {join:" • "}a{|}b{|}c{/join}  the parts that have text, joined by the separator
 *   {{  }}                        a literal { or }
 *
 * Plain text only: no code, no HTML (< and > are refused), bounded size and nesting, and the
 * rendering is a single walk of the parsed template, so a template can never be slow.
 */

/** the longest template accepted (characters) */
export const MAX_TEMPLATE_CHARS = 1000;
/** blocks ({?..}, {!..}, {join}) nested at most this deep */
export const MAX_TEMPLATE_DEPTH = 6;
/** the longest join separator */
export const MAX_SEPARATOR_CHARS = 8;

export type TemplateNode =
  | { t: "text"; v: string }
  | { t: "field"; name: string }
  | { t: "if"; name: string; negate: boolean; body: TemplateNode[] }
  | { t: "join"; sep: string; parts: TemplateNode[][] };

export type ParseResult = { ok: true; nodes: TemplateNode[] } | { ok: false; error: string };

type Frame =
  | { kind: "root"; nodes: TemplateNode[] }
  | { kind: "if"; name: string; negate: boolean; nodes: TemplateNode[] }
  | { kind: "join"; sep: string; parts: TemplateNode[][]; nodes: TemplateNode[] };

const FIELD = /^[a-zA-Z][a-zA-Z0-9]*$/;
const JOIN = /^join:"([^"{}]*)"$/;

/** a control character other than tab and newline */
function isControl(code: number): boolean {
  return (code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f;
}

/** the text without control characters (tab and newline kept) */
export function stripControl(s: string): string {
  let out = "";
  for (const ch of s) if (!isControl(ch.charCodeAt(0))) out += ch;
  return out;
}

/** Parses a template; `fields` lists the field names it may use. */
export function parseTemplate(src: string, fields: ReadonlySet<string>): ParseResult {
  if (src.length > MAX_TEMPLATE_CHARS) {
    return { ok: false, error: `Too long: at most ${MAX_TEMPLATE_CHARS} characters` };
  }
  if (/[<>]/.test(src)) return { ok: false, error: "Plain text only: < and > are not allowed" };
  if (stripControl(src) !== src) return { ok: false, error: "Contains a control character" };
  const stack: Frame[] = [{ kind: "root", nodes: [] }];
  const top = () => stack[stack.length - 1] as Frame;
  let text = "";
  const flush = () => {
    if (text) top().nodes.push({ t: "text", v: text });
    text = "";
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i] as string;
    if (ch === "}") {
      if (src[i + 1] !== "}")
        return { ok: false, error: `Unexpected "}" at ${i + 1} (write }} for a literal })` };
      text += "}";
      i += 2;
      continue;
    }
    if (ch !== "{") {
      text += ch;
      i += 1;
      continue;
    }
    if (src[i + 1] === "{") {
      text += "{";
      i += 2;
      continue;
    }
    const end = src.indexOf("}", i + 1);
    if (end === -1) return { ok: false, error: `Unclosed "{" at ${i + 1}` };
    const tag = src.slice(i + 1, end);
    i = end + 1;
    flush();
    const problem = applyTag(tag, stack, fields);
    if (problem) return { ok: false, error: problem };
  }
  flush();
  const open = top();
  if (open.kind === "if")
    return {
      ok: false,
      error: `{${open.negate ? "!" : "?"}${open.name}} is never closed with {/${open.name}}`,
    };
  if (open.kind === "join") return { ok: false, error: "{join} is never closed with {/join}" };
  return { ok: true, nodes: open.nodes };
}

function applyTag(tag: string, stack: Frame[], fields: ReadonlySet<string>): string | null {
  const top = stack[stack.length - 1] as Frame;
  const known = (name: string) =>
    FIELD.test(name) && fields.has(name) ? null : `Unknown field "${name}"`;
  const depthProblem = () =>
    stack.length > MAX_TEMPLATE_DEPTH ? `Blocks nested more than ${MAX_TEMPLATE_DEPTH} deep` : null;

  if (tag.startsWith("?") || tag.startsWith("!")) {
    const name = tag.slice(1);
    const problem = known(name) ?? depthProblem();
    if (problem) return problem;
    stack.push({ kind: "if", name, negate: tag.startsWith("!"), nodes: [] });
    return null;
  }
  if (tag.startsWith("join")) {
    const m = JOIN.exec(tag);
    if (!m) return `Write a join as {join:"separator"}, e.g. {join:" • "}`;
    const sep = m[1] as string;
    if (sep.length > MAX_SEPARATOR_CHARS) {
      return `A join separator has at most ${MAX_SEPARATOR_CHARS} characters`;
    }
    const problem = depthProblem();
    if (problem) return problem;
    stack.push({ kind: "join", sep, parts: [], nodes: [] });
    return null;
  }
  if (tag === "|") {
    if (top.kind !== "join") return "{|} separates the parts of a {join} only";
    top.parts.push(top.nodes);
    top.nodes = [];
    return null;
  }
  if (tag.startsWith("/")) {
    const name = tag.slice(1);
    if (top.kind === "root") return `{/${name}} closes nothing`;
    if (top.kind === "join") {
      if (name !== "join") return `{/${name}} found where {/join} was expected`;
      stack.pop();
      const parent = stack[stack.length - 1] as Frame;
      parent.nodes.push({ t: "join", sep: top.sep, parts: [...top.parts, top.nodes] });
      return null;
    }
    if (name !== top.name) return `{/${name}} found where {/${top.name}} was expected`;
    stack.pop();
    const parent = stack[stack.length - 1] as Frame;
    parent.nodes.push({ t: "if", name, negate: top.negate, body: top.nodes });
    return null;
  }
  const problem = known(tag);
  if (problem) return problem;
  top.nodes.push({ t: "field", name: tag });
  return null;
}

/** Renders parsed nodes with the given field values (absent = empty). */
export function renderTemplate(
  nodes: readonly TemplateNode[],
  values: Readonly<Record<string, string>>,
): string {
  let out = "";
  for (const n of nodes) {
    if (n.t === "text") out += n.v;
    else if (n.t === "field") out += values[n.name] ?? "";
    else if (n.t === "if") {
      if (Boolean(values[n.name]) !== n.negate) out += renderTemplate(n.body, values);
    } else {
      out += n.parts
        .map((p) => renderTemplate(p, values))
        .filter((s) => s.trim() !== "")
        .join(n.sep);
    }
  }
  return out;
}

/**
 * The finished text: lines with nothing but spaces are dropped, control characters removed,
 * at most `maxLines` lines and `maxChars` characters (cut with "…").
 */
export function finishText(text: string, maxLines: number, maxChars: number): string {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(stripControl)
    .filter((l) => l.trim() !== "")
    .slice(0, maxLines);
  const joined = lines.join("\n");
  return joined.length > maxChars ? `${joined.slice(0, maxChars - 1)}…` : joined;
}
