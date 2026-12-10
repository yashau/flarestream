/**
 * Localized titles for sources whose releases are named in another language (Rutor: Russian,
 * Comando: Brazilian Portuguese). The engine matches release names against the English
 * title and its aliases only, so a release named by its local title is renamed to the
 * English title here, keeping everything after the title (year, quality, audio tags).
 */
import type { MediaMeta } from "../core/types.ts";
import { titleKey } from "../engine/text.ts";

/**
 * The meta's localized titles for a language, best first: the listed tags in order
 * ("pt-BR"), then any other country of the same language ("pt-PT"). Deduplicated.
 */
export function localTitlesFor(meta: MediaMeta, tags: readonly string[]): string[] {
  const all = meta.localTitles ?? {};
  const langs = new Set(tags.map((t) => t.split("-")[0]?.toLowerCase() ?? ""));
  const ordered = [
    ...tags.map((t) => all[t]),
    ...Object.entries(all)
      .filter(([tag]) => langs.has(tag.split("-")[0]?.toLowerCase() ?? ""))
      .map(([, title]) => title),
  ];
  const out: string[] = [];
  for (const t of ordered) {
    const s = t?.trim();
    if (s && !out.some((o) => titleKey(o) === titleKey(s))) out.push(s);
  }
  return out;
}

/** longest run of words, counted from the start of a name, a title spans */
const MAX_TITLE_WORDS = 15;

/**
 * Renames a release whose name starts with one of `from` (compared like the engine compares
 * titles: case, accents and punctuation ignored) to start with `to` instead:
 * "Contra.o.Tempo.2006.1080p" with from ["Contra o Tempo"] → "Déjà Vu 2006.1080p".
 * Leading "[site]" tags and "site.com - " prefixes are dropped first. null when no title
 * matches.
 */
export function retitle(name: string, from: readonly string[], to: string): string | null {
  const keys = new Set(from.map(titleKey).filter((k) => k !== ""));
  if (keys.size === 0) return null;
  const body = name
    .replace(/^\s*(?:\[[^\]]*\]\s*)+/, "")
    .replace(/^\s*(?:www\.)?[\w-]+\.(?:com|org|net|to|info)\s+-\s*/i, "");
  const words = [...body.matchAll(/[^\s._]+/g)].slice(0, MAX_TITLE_WORDS);
  let end = -1;
  for (let i = 0; i < words.length; i++) {
    const text = words
      .slice(0, i + 1)
      .map((w) => w[0])
      .join(" ");
    if (keys.has(titleKey(text))) {
      const last = words[i];
      if (last) end = last.index + last[0].length;
    }
  }
  if (end < 0) return null;
  const rest = body.slice(end).replace(/^[\s._:,–-]+/, "");
  return rest ? `${to} ${rest}` : to;
}
