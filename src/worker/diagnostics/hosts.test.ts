/**
 * Every outside host named in the Worker's code needs a provider check (diagnostics/) or a
 * line below saying why it is not a provider. A new provider without a check fails here.
 * node:fs is imported dynamically because the Worker tsconfig has no Node types.
 */
import { debridDescriptors } from "@shared/debrid-providers.ts";
import { describe, expect, it } from "vite-plus/test";
import { diagnosedHosts } from "./index.ts";

const fsModule = "node:fs";
const { readdirSync, readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
  readdirSync: (dir: string, opts: { recursive: true }) => string[];
  readFileSync: (file: string, enc: "utf8") => string;
};

/** hosts the Worker names but never calls as a provider, and why */
const NOT_PROVIDERS: Record<string, string> = {
  "image.tmdb.org": "TMDB image URLs handed to the player",
  "images.metahub.space": "poster URLs handed to the player",
  "www.imdb.com": "link shown in a title's links",
  "imdb.com": "link shown in a title's links",
  "myanimelist.net": "link shown in a title's links",
  "anilist.co": "link shown in a title's links",
  "kitsu.app": "link shown in a title's links",
  "www.strem.io": "link shown in a title's links",
  "web.stremio.com": "install link on the install page",
  "github.com": "documentation link in a comment",
  "developers.cloudflare.com": "documentation link in a comment",
  "debridmediamanager.com": "hash list page address, parsed, never fetched",
  "thetvdb.com": "attribution link",
  "www.themoviedb.org": "attribution and list links",
  "fanart.tv": "attribution link",
  "mdblist.com": "list link format, parsed, never fetched",
  "api.cloudflare.com":
    "Access policy sync (auth/access-sync.ts), opt-in with an API token; its own status route",
  x: "placeholder base for parsing relative URLs",
  // every debrid service's "where to get the API key" page, linked in the admin UI (unless
  // the page is on the service's API host, which its health check covers)
  ...Object.fromEntries(
    debridDescriptors()
      .map((d) => [new URL(d.key.url).host, `${d.name} API key page link`])
      .filter(([host]) => !diagnosedHosts().has(host ?? "")),
  ),
};

/** hosts that no longer serve anything, and why: the Worker must not name them again */
const RETIRED: Record<string, string> = {
  "search-api.torbox.app": "TorBox retired its search API (the name has no DNS record)",
};

/** placeholders in examples and docs */
const PLACEHOLDER = /(^|\.)example(\.com|\.org)?$|^localhost$|^invalid$|^host$/;

const ROOTS = ["src/worker", "src/shared"];
const CHECKS = "src/worker/diagnostics/";
const HOST_RE = /\bhttps?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*)/gi;

function namedHosts(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const root of ROOTS) {
    for (const rel of readdirSync(root, { recursive: true })) {
      const file = `${root}/${rel.replaceAll("\\", "/")}`;
      // the checks themselves name every host: only the code they check counts
      if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file) || file.startsWith(CHECKS)) continue;
      for (const m of readFileSync(file, "utf8").matchAll(HOST_RE)) {
        const host = (m[1] ?? "").toLowerCase();
        if (PLACEHOLDER.test(host)) continue;
        out.set(host, [...(out.get(host) ?? []), file]);
      }
    }
  }
  return out;
}

describe("outbound host coverage", () => {
  const hosts = namedHosts();
  const diagnosed = diagnosedHosts();

  it("finds the hosts (the scan itself works)", () => {
    expect(hosts.has("api.themoviedb.org")).toBe(true);
    expect(hosts.has("api.knaben.org")).toBe(true);
  });

  it("every host the Worker names has a provider check or a reason", () => {
    const missing = [...hosts.keys()]
      .filter((h) => !diagnosed.has(h) && !(h in NOT_PROVIDERS))
      .map((h) => `${h} (${[...new Set(hosts.get(h))].join(", ")})`);
    expect(missing).toEqual([]);
  });

  it("lists no host that the code no longer names", () => {
    expect(Object.keys(NOT_PROVIDERS).filter((h) => !hosts.has(h))).toEqual([]);
    expect([...diagnosed].filter((h) => !hosts.has(h))).toEqual([]);
  });

  it("no host is both checked and excused", () => {
    expect([...diagnosed].filter((h) => h in NOT_PROVIDERS)).toEqual([]);
  });

  it("names no retired host, and checks none", () => {
    expect(Object.keys(RETIRED).filter((h) => hosts.has(h))).toEqual([]);
    expect(Object.keys(RETIRED).filter((h) => diagnosed.has(h))).toEqual([]);
  });
});
