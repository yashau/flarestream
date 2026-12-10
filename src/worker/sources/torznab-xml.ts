/**
 * Minimal Torznab XML reading (workerd has no DOMParser): the RSS <item> list with its
 * torznab:attr values, the <caps> search capabilities and <error> replies. Only the
 * elements we use are read; anything unexpected is ignored rather than fatal.
 */

export interface TorznabItem {
  title: string;
  guid: string | null;
  link: string | null;
  size: number | null;
  enclosureUrl: string | null;
  /** torznab:attr / newznab:attr name → value (lowercase names) */
  attrs: Map<string, string>;
  indexer: string | null;
}

export interface TorznabCaps {
  search: SearchCap;
  tvSearch: SearchCap;
  movieSearch: SearchCap;
}

export interface SearchCap {
  available: boolean;
  /** lowercase supportedParams, e.g. ["q", "imdbid", "season", "ep"] */
  params: string[];
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

export function decodeXml(text: string): string {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(text);
  if (cdata) return cdata[1] ?? "";
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function tagText(xml: string, tag: string): string | null {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i").exec(xml);
  return m ? decodeXml(m[1] ?? "").trim() : null;
}

/** attribute values of the first `<tag …>` (lowercase attribute names) */
function tagAttrs(xml: string, tag: string): Map<string, string> | null {
  const m = new RegExp(`<${tag}\\s([^>]*?)/?>`, "i").exec(xml);
  return m ? parseAttrs(m[1] ?? "") : null;
}

function parseAttrs(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of text.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    out.set((m[1] ?? "").toLowerCase(), decodeXml(m[3] ?? m[4] ?? ""));
  }
  return out;
}

const toNumber = (v: string | null | undefined): number | null => {
  if (v == null || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** `<error code="100" description="…"/>` → description, else null */
export function torznabError(xml: string): string | null {
  const head = xml.slice(0, 2000);
  if (!/<error[\s>]/i.test(head) || /<rss[\s>]/i.test(head)) return null;
  const attrs = tagAttrs(head, "error");
  if (!attrs) return null;
  const code = attrs.get("code");
  const desc = attrs.get("description") ?? "error";
  return code ? `${desc} (code ${code})` : desc;
}

export function parseTorznabItems(xml: string): TorznabItem[] {
  const items: TorznabItem[] = [];
  for (const m of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
    const body = m[1] ?? "";
    const title = tagText(body, "title");
    if (!title) continue;
    const attrs = new Map<string, string>();
    for (const a of body.matchAll(/<(?:torznab|newznab):attr\s([^>]*?)\/?>/gi)) {
      const kv = parseAttrs(a[1] ?? "");
      const name = kv.get("name")?.toLowerCase();
      const value = kv.get("value");
      if (name && value !== undefined && !attrs.has(name)) attrs.set(name, value);
    }
    const enclosure = tagAttrs(body, "enclosure");
    const indexerAttrs = tagAttrs(body, "jackettindexer") ?? tagAttrs(body, "prowlarrindexer");
    items.push({
      title,
      guid: tagText(body, "guid"),
      link: tagText(body, "link"),
      size:
        toNumber(tagText(body, "size")) ??
        toNumber(attrs.get("size")) ??
        toNumber(enclosure?.get("length")),
      enclosureUrl: enclosure?.get("url") ?? null,
      attrs,
      indexer:
        tagText(body, "jackettindexer") ??
        tagText(body, "prowlarrindexer") ??
        indexerAttrs?.get("id") ??
        null,
    });
  }
  return items;
}

const NO_CAP: SearchCap = { available: false, params: [] };

function cap(xml: string, tag: string): SearchCap {
  const attrs = tagAttrs(xml, tag);
  if (!attrs) return NO_CAP;
  return {
    available: (attrs.get("available") ?? "no").toLowerCase() === "yes",
    params: (attrs.get("supportedparams") ?? "q")
      .split(",")
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean),
  };
}

export function parseTorznabCaps(xml: string): TorznabCaps | null {
  const searching = /<searching(?:\s[^>]*)?>([\s\S]*?)<\/searching>/i.exec(xml)?.[1];
  if (searching === undefined) return null;
  return {
    search: cap(searching, "search"),
    tvSearch: cap(searching, "tv-search"),
    movieSearch: cap(searching, "movie-search"),
  };
}
