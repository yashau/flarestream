/**
 * Every cache lives for one deploy (owner rule: "every single thing should be cleared on a
 * deploy"). This is the one place that makes it so, below every cache in the code:
 *
 * - KV: the Worker's env is scoped once where a request or cron event enters (app.ts,
 *   scheduled.ts), and the scoped env's CACHE prefixes every key with the deployed Worker
 *   version (`deploy:<version>:<key>`). A new deploy reads and writes under a new prefix, so it
 *   misses every entry the previous one wrote; those expire by their TTL. A cache added later
 *   is per deploy without doing anything.
 * - Cache API: the scoped edge cache puts the version in the path of every entry
 *   (`/u/_cache/<version>/…`), the same way.
 * - In-isolate memos (module-level maps): a deploy runs new isolates, so they start empty.
 *
 * The only keys kept across deploys are DEPLOY_SURVIVING_KV_PREFIXES: state that protects an
 * outside quota or keeps us off a site's ban list, where forgetting it on a deploy would make
 * every isolate ask the refusing service again at once. Adding one is a reviewed change
 * (deploy-cache.test.ts lists them). D1 data is not a cache and is untouched.
 */
import type { EdgeCache } from "./edge-cache.ts";
import { deployVersion, type AppEnv } from "./env.ts";

/**
 * KV key prefixes that survive a deploy, and why. Literal strings (lib/ never imports feature
 * modules); deploy-cache.test.ts checks each against the module that writes it.
 */
export const DEPLOY_SURVIVING_KV_PREFIXES: Readonly<Record<string, string>> = {
  "budget:v1:":
    "TorBox uncached adds per account in the last hour (debrid/budget.ts): forgetting them lets a deploy spend the hour's adds again and hit TorBox's own limit",
  "browse:mdblist:pause":
    "MDBList quota pause until its reset (browse/ratings/mdblist.ts): the free tier allows ~1000 calls a day",
  "src:cooldown:v1:":
    "a public site answered 429/403 (sources/cooldown.ts): asking again before its Retry-After digs deeper into an address-range ban",
  "browse:anime:v5:down:":
    "an anime service refused us or failed (browse/anime/store.ts): its Retry-After (60 s at least) is honoured by every isolate",
};

/** The KV key a deploy's cache uses for `key` (state keys are kept as they are). */
export function deployKvKey(version: string, key: string): string {
  for (const prefix of Object.keys(DEPLOY_SURVIVING_KV_PREFIXES)) {
    if (key.startsWith(prefix)) return key;
  }
  return `deploy:${version}:${key}`;
}

const scopedNamespaces = new WeakMap<KVNamespace, Map<string, KVNamespace>>();
const scopedOnes = new WeakSet<object>();

/**
 * `ns` with every key scoped to `version`. One wrapper per namespace and version, so memos
 * keyed by the namespace object (anime/index.ts) keep working across requests.
 */
export function deployScopedKv(ns: KVNamespace, version: string): KVNamespace {
  if (scopedOnes.has(ns)) return ns;
  let byVersion = scopedNamespaces.get(ns);
  if (!byVersion) {
    byVersion = new Map();
    scopedNamespaces.set(ns, byVersion);
  }
  const known = byVersion.get(version);
  if (known) return known;
  const scoped = scopeKv(ns, version);
  scopedOnes.add(scoped);
  byVersion.set(version, scoped);
  return scoped;
}

function scopeKv(ns: KVNamespace, version: string): KVNamespace {
  const scope = (key: string) => deployKvKey(version, key);
  const unscope = (key: string) => {
    const prefix = `deploy:${version}:`;
    return key.startsWith(prefix) ? key.slice(prefix.length) : key;
  };
  const call = (name: string, args: unknown[]): unknown =>
    Reflect.apply(Reflect.get(ns, name) as (...a: unknown[]) => unknown, ns, args);

  /** get / getWithMetadata: one key, or a list of keys whose result map is keyed back */
  const read =
    (name: "get" | "getWithMetadata") =>
    async (key: string | string[], ...rest: unknown[]): Promise<unknown> => {
      if (!Array.isArray(key)) return call(name, [scope(key), ...rest]);
      const out = await call(name, [key.map(scope), ...rest]);
      if (!(out instanceof Map)) return out;
      return new Map([...out.entries()].map(([k, v]) => [unscope(String(k)), v]));
    };

  const methods: Record<string, unknown> = {
    get: read("get"),
    getWithMetadata: read("getWithMetadata"),
    put: (key: string, ...rest: unknown[]) => call("put", [scope(key), ...rest]),
    delete: (key: string) => call("delete", [scope(key)]),
    list: async (opts: { prefix?: string | null } & Record<string, unknown> = {}) => {
      const out = (await call("list", [{ ...opts, prefix: scope(opts.prefix ?? "") }])) as {
        keys: { name: string }[];
      };
      return { ...out, keys: out.keys.map((k) => ({ ...k, name: unscope(k.name) })) };
    },
  };
  return new Proxy(ns, {
    get(target, prop) {
      if (typeof prop === "string" && prop in methods) return methods[prop];
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** Where every Cache API entry of the app lives (lib/edge-cache.ts builds the rest). */
export const EDGE_CACHE_ROOT = "/u/_cache/";

/** `cache` with the deploy version in the path of every entry; null stays null. */
export function deployScopedEdge(cache: EdgeCache | null, version: string): EdgeCache | null {
  if (!cache) return null;
  const segment = encodeURIComponent(version);
  const scope = (request: Request): Request => {
    const url = new URL(request.url);
    const rest = url.pathname.startsWith(EDGE_CACHE_ROOT)
      ? url.pathname.slice(EDGE_CACHE_ROOT.length)
      : url.pathname.replace(/^\/+/, "");
    url.pathname = `${EDGE_CACHE_ROOT}${segment}/${rest}`;
    return new Request(url.toString(), request);
  };
  return {
    match: (request) => cache.match(scope(request)),
    put: (request, response) => cache.put(scope(request), response),
  };
}

/**
 * The env every module sees: CACHE scoped to the deployed version. Idempotent (an env
 * scoped once is returned as is).
 */
export function deployScoped<E extends AppEnv>(env: E): E {
  if (scopedOnes.has(env)) return env;
  const scoped: E = env.CACHE
    ? { ...env, CACHE: deployScopedKv(env.CACHE, deployVersion(env)) }
    : { ...env };
  scopedOnes.add(scoped);
  return scoped;
}
