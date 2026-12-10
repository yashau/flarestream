/**
 * Localized titles (TMDB translations) for sources searched in another language (Rutor:
 * Russian).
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
