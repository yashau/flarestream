import { DEBRID_PROVIDERS, debridName, type DebridProviderId } from "@shared/debrid-providers.ts";
import type {
  DebridFile,
  EngineApi,
  PlayTarget,
  ResolveErrorCode,
  ResolveResult,
} from "../core/types.ts";
import { HttpError, redactSecrets } from "../lib/http.ts";
import { createKvCache, sha256Hex, type KvCache } from "../lib/kv-cache.ts";

/** display names by provider id (from the descriptors, src/shared/debrid-providers.ts) */
export const PROVIDER_NAMES = Object.fromEntries(
  DEBRID_PROVIDERS.map((id) => [id, debridName(id)]),
) as Record<DebridProviderId, string>;

const VIDEO_EXT = /\.(mkv|mp4|m4v|avi|mov|wmv|ts|m2ts|mpg|mpeg|webm|flv|vob|iso)$/i;

export function isVideoName(name: string): boolean {
  return VIDEO_EXT.test(name);
}

/** Thrown for provider failures; the message is safe to show in the admin UI / logs. */
export class DebridError extends Error {
  override readonly name = "DebridError";
  readonly code: ResolveErrorCode;
  /** the provider's own error code, e.g. TorBox "DOWNLOAD_NOT_CACHED" or RD "35" */
  readonly providerCode: string | null;
  constructor(message: string, code: ResolveErrorCode, providerCode: string | null = null) {
    super(message);
    this.code = code;
    this.providerCode = providerCode;
  }
}

/** Provider-specific reading of an error body. */
export interface ErrorReading {
  /** human text from the provider */
  text: string | null;
  /** provider error code, if any */
  providerCode: string | null;
  /** classification overriding the HTTP-status based one */
  code?: ResolveErrorCode;
}

/** "TypeError: boom" for an unknown thrown value, with the API key scrubbed and capped. */
export function describeUnexpected(err: unknown, apiKey: string): string {
  const kind = err instanceof Error ? err.name || "Error" : typeof err;
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const text = redactSecrets(raw, [apiKey])
    .replace(/([?&](?:api_?key|apikey|token|key)=)[^&\s]+/gi, "$1***")
    .slice(0, 160);
  return text ? `${kind}: ${text}` : kind;
}

/** HTTP statuses that mean "the service is down" (incl. Cloudflare origin errors 52x). */
const UNAVAILABLE_STATUSES: ReadonlySet<number> = new Set([502, 503, 504, 520, 521, 522, 523, 524]);

/** Maps an HttpError (with the provider's parsed error body) to a clear DebridError. */
export function toDebridError(
  provider: DebridProviderId,
  err: unknown,
  apiKey: string,
  read: (body: unknown) => ErrorReading,
): DebridError {
  const name = PROVIDER_NAMES[provider];
  if (err instanceof DebridError) return err;
  if (!(err instanceof HttpError)) {
    // a bug or an unclassified runtime failure: keep what it was so it can be diagnosed
    const what = describeUnexpected(err, apiKey);
    console.error(`${name}: unexpected error (${what})`);
    return new DebridError(`${name}: unexpected error (${what})`, "provider");
  }
  const reading = read(err.body);
  const suffix = reading.text ? `: ${redactSecrets(reading.text, [apiKey]).slice(0, 200)}` : "";
  const pc = reading.providerCode;
  if (err.status === 401 || (err.status === 403 && (!reading.code || reading.code === "auth"))) {
    return new DebridError(
      `${name} rejected the API key (HTTP ${err.status})${suffix}`,
      "auth",
      pc,
    );
  }
  if (err.status === 429 && (!reading.code || reading.code === "rate_limited")) {
    const wait = err.retryAfterMs ? ` (retry in ${Math.ceil(err.retryAfterMs / 1000)}s)` : "";
    return new DebridError(`${name} rate limit reached${wait}${suffix}`, "rate_limited", pc);
  }
  if (err.kind === "timeout" || err.kind === "network" || err.kind === "aborted") {
    return new DebridError(`${name} did not respond (${err.kind})`, "network");
  }
  if (!reading.code && err.status !== null && UNAVAILABLE_STATUSES.has(err.status)) {
    return new DebridError(`${name} is unavailable (HTTP ${err.status})`, "network", pc);
  }
  const status = err.status ? ` (HTTP ${err.status})` : "";
  return new DebridError(`${name} error${status}${suffix}`, reading.code ?? "provider", pc);
}

export function errorResult(err: DebridError): ResolveResult {
  return { status: "error", message: err.message, code: err.code };
}

export function failure(message: string, code: ResolveErrorCode): ResolveResult {
  return { status: "error", message, code };
}

/**
 * Picks the file to play: the hinted file when it is an existing video file, else the
 * engine's selectFile.
 */
export function chooseFile(
  files: DebridFile[],
  target: PlayTarget,
  selectFile: EngineApi["selectFile"],
  hinted?: DebridFile | null,
): DebridFile | null {
  const hint =
    hinted ??
    (target.fileId != null && target.fileId !== ""
      ? files.find((f) => f.id === target.fileId)
      : undefined);
  if (hint && isVideoName(hint.name)) return hint;
  return selectFile(files, target);
}

/** SHA-256 of provider + api key, used in cache keys instead of the key itself. */
const keyHashes = new Map<string, Promise<string>>();
export function accountKeyHash(provider: DebridProviderId, apiKey: string): Promise<string> {
  const id = `${provider}:${apiKey}`;
  let h = keyHashes.get(id);
  if (!h) {
    h = sha256Hex(id).then((hex) => hex.slice(0, 32));
    keyHashes.set(id, h);
  }
  return h;
}

/** resolved links (CachedLink); the stored shape is pinned by cache-shapes.test.ts */
export const LINK_CACHE_PREFIX = "dl:v2:";

export interface CachedLink {
  url: string;
  filename: string | null;
}

/**
 * Resolved-link cache. Key: provider + SHA-256(api key) (never the key) + info hash +
 * file selector (hinted file id, else season/episode, else "main") + viewer IP (links
 * can be CDN-node specific, and a link made for one viewer must not go to another).
 */
export class LinkCache {
  private readonly kv: KvCache;
  private readonly provider: DebridProviderId;
  private readonly apiKey: string;
  private readonly ttlSeconds: number;
  constructor(
    provider: DebridProviderId,
    apiKey: string,
    ns: KVNamespace | undefined,
    ttlSeconds: number,
  ) {
    this.provider = provider;
    this.apiKey = apiKey;
    this.ttlSeconds = ttlSeconds;
    this.kv = createKvCache(ns, LINK_CACHE_PREFIX);
  }

  private async key(target: PlayTarget): Promise<string> {
    const selector = target.fileId
      ? `f${target.fileId}`
      : target.season !== null && target.episode !== null
        ? `s${target.season}e${target.episode}`
        : "main";
    const ip = target.clientIp?.trim() || "-";
    const hash = await accountKeyHash(this.provider, this.apiKey);
    return `${this.provider}:${hash}:${target.infoHash.toLowerCase()}:${selector}:${ip}`;
  }

  async get(target: PlayTarget): Promise<CachedLink | null> {
    return this.kv.get<CachedLink>(await this.key(target));
  }

  async put(target: PlayTarget, link: CachedLink): Promise<void> {
    await this.kv.put(await this.key(target), link, this.ttlSeconds);
  }
}

export function basename(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

/** "Root/Season 1/E01.mkv" → "Season 1/E01.mkv"; single-segment names are unchanged. */
export function stripRootFolder(path: string): string {
  const parts = path.replace(/^[\\/]+/, "").split(/[\\/]/);
  return parts.length > 1 ? parts.slice(1).join("/") : (parts[0] ?? path);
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
