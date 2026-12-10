import type { DebridProviderId } from "@shared/api.ts";
import type { DebridFile, EngineApi, PlayTarget, ResolveResult } from "../core/types.ts";
import { HttpError, redactSecrets } from "../lib/http.ts";
import { createKvCache, sha256Hex, type KvCache } from "../lib/kv-cache.ts";

export const LINK_CACHE_TTL_SECONDS = 3600;
export const PROVIDER_NAMES: Record<DebridProviderId, string> = {
  torbox: "TorBox",
  realdebrid: "Real-Debrid",
};

const VIDEO_EXT = /\.(mkv|mp4|m4v|avi|mov|wmv|ts|m2ts|mpg|mpeg|webm|flv|vob|iso)$/i;

export function isVideoName(name: string): boolean {
  return VIDEO_EXT.test(name);
}

/** Thrown for provider failures; the message is safe to show in the admin UI / logs. */
export class DebridError extends Error {
  override readonly name = "DebridError";
  readonly code: "auth" | "rate_limited" | "provider" | "network";
  constructor(message: string, code: DebridError["code"]) {
    super(message);
    this.code = code;
  }
}

/**
 * Maps an HttpError (with the provider's parsed error body) to a clear DebridError.
 * `detail` extracts the provider's own error text from the body.
 */
export function toDebridError(
  provider: DebridProviderId,
  err: unknown,
  apiKey: string,
  detail: (body: unknown) => string | null,
): DebridError {
  const name = PROVIDER_NAMES[provider];
  if (err instanceof DebridError) return err;
  if (!(err instanceof HttpError)) {
    return new DebridError(`${name}: unexpected error`, "provider");
  }
  const said = detail(err.body);
  const suffix = said ? `: ${redactSecrets(said, [apiKey]).slice(0, 200)}` : "";
  if (err.status === 401 || err.status === 403) {
    return new DebridError(`${name} rejected the API key (HTTP ${err.status})${suffix}`, "auth");
  }
  if (err.status === 429) {
    const wait = err.retryAfterMs ? ` (retry in ${Math.ceil(err.retryAfterMs / 1000)}s)` : "";
    return new DebridError(`${name} rate limit reached${wait}${suffix}`, "rate_limited");
  }
  if (err.kind === "timeout" || err.kind === "network" || err.kind === "aborted") {
    return new DebridError(`${name} did not respond (${err.kind})`, "network");
  }
  const status = err.status ? ` (HTTP ${err.status})` : "";
  return new DebridError(`${name} error${status}${suffix}`, "provider");
}

export function errorResult(err: DebridError): ResolveResult {
  return { status: "error", message: err.message };
}

/**
 * Picks the file to play: the availability hint when it names an existing video file,
 * else the engine's selectFile.
 */
export function chooseFile(
  files: DebridFile[],
  target: PlayTarget,
  selectFile: EngineApi["selectFile"],
): DebridFile | null {
  if (target.fileId != null && target.fileId !== "") {
    const hinted = files.find((f) => f.id === target.fileId);
    if (hinted && isVideoName(hinted.name)) return hinted;
  }
  return selectFile(files, target);
}

export interface CachedLink {
  url: string;
  filename: string | null;
}

/**
 * Resolved-link cache. Key: provider + SHA-256(api key) (never the key) + info hash +
 * file selector (hinted file id, else season/episode, else "main").
 */
export class LinkCache {
  private readonly kv: KvCache;
  private readonly provider: DebridProviderId;
  private readonly apiKey: string;
  private keyHash: Promise<string> | null = null;
  constructor(provider: DebridProviderId, apiKey: string, ns: KVNamespace | undefined) {
    this.provider = provider;
    this.apiKey = apiKey;
    this.kv = createKvCache(ns, "dl:v1:");
  }

  private async key(target: PlayTarget): Promise<string> {
    this.keyHash ??= sha256Hex(`${this.provider}:${this.apiKey}`);
    const selector = target.fileId
      ? `f${target.fileId}`
      : target.season !== null && target.episode !== null
        ? `s${target.season}e${target.episode}`
        : "main";
    return `${this.provider}:${(await this.keyHash).slice(0, 32)}:${target.infoHash.toLowerCase()}:${selector}`;
  }

  async get(target: PlayTarget): Promise<CachedLink | null> {
    return this.kv.get<CachedLink>(await this.key(target));
  }

  async put(target: PlayTarget, link: CachedLink): Promise<void> {
    await this.kv.put(await this.key(target), link, LINK_CACHE_TTL_SECONDS);
  }
}

export function basename(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export function magnetFor(infoHash: string, title?: string | null): string {
  const dn = title ? `&dn=${encodeURIComponent(title)}` : "";
  return `magnet:?xt=urn:btih:${infoHash.toLowerCase()}${dn}`;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function isInfoHash(h: string): boolean {
  return /^[0-9a-f]{40}$/.test(h);
}
