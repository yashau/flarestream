/**
 * Debrid Media Manager hash list pages (github.com/debridmediamanager/hashlists, served at
 * hashlists.debridmediamanager.com). Format, checked against the repo (Dec 2026):
 * - `<uuid>.html`: an iframe whose src is https://debridmediamanager.com/hashlist#<data>,
 *   <data> = JSON compressed with the URL-safe LZ encoding (lz.ts). The JSON is either an
 *   array of {filename, hash, bytes} or {title, torrents: [{filename, hash, bytes}]}.
 * - Large lists were moved to `lists/<uuid>.txt` (the old page, unchanged); their
 *   `<uuid>.html` became a stub pointing at `hashlist#id=<uuid>`.
 * `filename` is the torrent's name; there is no IMDb id, so search goes by title key.
 */
import { titleKey } from "../../engine/text.ts";
import { decodeUriLz } from "./lz.ts";

export interface HashlistEntry {
  hash: string;
  title: string;
  sizeBytes: number | null;
}

export type ParsedPage =
  | { kind: "list"; entries: HashlistEntry[] }
  /** stub page: the list lives in lists/<id>.txt */
  | { kind: "ref"; id: string }
  | { kind: "invalid" };

const FRAGMENT = /debridmediamanager\.com\/hashlist#([^"'\s<>]+)/;
const HASH = /^[0-9a-f]{40}$/;
const MAX_TITLE = 300;

interface RawEntry {
  filename?: unknown;
  hash?: unknown;
  bytes?: unknown;
}

export function parsePage(html: string): ParsedPage {
  const m = FRAGMENT.exec(html);
  if (!m) return { kind: "invalid" };
  const frag = m[1] as string;
  if (frag.startsWith("id=")) return { kind: "ref", id: frag.slice(3) };
  const text = decodeUriLz(frag);
  if (text === null) return { kind: "invalid" };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { kind: "invalid" };
  }
  const list = Array.isArray(data) ? data : (data as { torrents?: unknown } | null)?.torrents;
  if (!Array.isArray(list)) return { kind: "invalid" };
  const seen = new Set<string>();
  const entries: HashlistEntry[] = [];
  for (const raw of list as RawEntry[]) {
    const hash = typeof raw?.hash === "string" ? raw.hash.trim().toLowerCase() : "";
    const title = typeof raw?.filename === "string" ? raw.filename.trim() : "";
    if (!HASH.test(hash) || !title || seen.has(hash)) continue;
    seen.add(hash);
    const bytes = typeof raw.bytes === "number" && raw.bytes > 0 ? Math.round(raw.bytes) : null;
    entries.push({ hash, title: title.slice(0, MAX_TITLE), sizeBytes: bytes });
  }
  return { kind: "list", entries };
}

/** Leading "[Group]" / "(tags)" blocks, removed before looking for the title. */
const LEADING_TAGS = /^(?:\s*[[(][^\])]*[\])])+/;
/**
 * Where the title part of a release name ends: a year, an episode / season marker, a
 * resolution, "complete", a bracket, or an anime " - 01" episode number.
 */
const TITLE_END =
  /(?:^|\s)(?:\(?((?:19|20)\d{2})\)?(?=\s|$)|s\d{1,2}(?:\s?e\d{1,4})?(?=\s|$|e|-)|season\s?\d|\d{1,2}x\d{2,3}(?=\s|$)|complete(?=\s|$)|(?:2160|1080|720|576|480)[pi](?=\s|$)|4k(?=\s|$)|[[(]|-\s?\d{1,4}(?=\s|$|v\d))/gi;

/**
 * Cheap title key for a release name (no full parse: millions of names are keyed during
 * import). Returns the engine's titleKey of the title part and the year when one ends it.
 */
export function releaseKey(name: string): { key: string; year: number | null } {
  const text = name.replace(LEADING_TAGS, "").replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
  TITLE_END.lastIndex = 0;
  let end = text.length;
  let year: number | null = null;
  for (let m = TITLE_END.exec(text); m; m = TITLE_END.exec(text)) {
    // a title can itself be a year ("1917", "2012"): only stop after some title text
    if (m.index === 0) continue;
    end = m.index;
    year = m[1] ? Number(m[1]) : null;
    break;
  }
  return { key: titleKey(text.slice(0, end)), year };
}
