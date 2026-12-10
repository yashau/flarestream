/**
 * Cloudflare Access JWT verification for the admin API (/api/*).
 * RS256 against the team's JWKS (https://<team>/cdn-cgi/access/certs), cached in module scope.
 * See https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
 */
import type { MiddlewareHandler } from "hono";
import { base64UrlToBytes } from "../lib/crypto.ts";
import type { HonoEnv } from "../lib/env.ts";

export const DEV_USER = "dev@localhost";
/** keys are refetched after this long even if every kid is known */
export const JWKS_TTL_MS = 60 * 60 * 1000;
/** minimum gap between forced refetches caused by unknown kids (protects against kid spam) */
export const JWKS_MIN_REFETCH_MS = 30 * 1000;
export const CLOCK_SKEW_S = 60;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AccessVerifierOptions {
  fetch?: FetchLike;
  now?: () => number;
}

export interface AccessClaims {
  aud?: string | string[];
  iss?: string;
  exp?: number;
  nbf?: number;
  email?: string;
  common_name?: string;
  sub?: string;
}

export class AccessError extends Error {
  readonly status: 401 | 403;
  constructor(message: string, status: 401 | 403) {
    super(message);
    this.status = status;
    this.name = "AccessError";
  }
}

interface JwksEntry {
  keys: Map<string, CryptoKey>;
  fetchedAt: number;
}

interface JwkLike {
  kid?: string;
  kty?: string;
  n?: string;
  e?: string;
  alg?: string;
}

export function normalizeTeamDomain(domain: string): string {
  return domain
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
}

function decodeJsonPart(part: string): unknown {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(part)));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function createAccessVerifier(opts: AccessVerifierOptions = {}) {
  const doFetch: FetchLike = opts.fetch ?? ((input, init) => fetch(input, init));
  const now = opts.now ?? (() => Date.now());
  const cache = new Map<string, JwksEntry>();
  let lastForcedRefetch = Number.NEGATIVE_INFINITY;

  async function loadKeys(team: string): Promise<JwksEntry> {
    const res = await doFetch(`https://${team}/cdn-cgi/access/certs`);
    if (!res.ok) throw new AccessError(`JWKS fetch failed (${res.status})`, 403);
    const body: unknown = await res.json();
    const keys = new Map<string, CryptoKey>();
    const list = isRecord(body) && Array.isArray(body.keys) ? (body.keys as unknown[]) : [];
    for (const raw of list) {
      if (!isRecord(raw)) continue;
      const jwk = raw as JwkLike;
      if (jwk.kty !== "RSA" || !jwk.kid || !jwk.n || !jwk.e) continue;
      const key = await crypto.subtle.importKey(
        "jwk",
        { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"],
      );
      keys.set(jwk.kid, key);
    }
    const entry = { keys, fetchedAt: now() };
    cache.set(team, entry);
    return entry;
  }

  async function keyFor(team: string, kid: string): Promise<CryptoKey> {
    let entry = cache.get(team);
    if (!entry || now() - entry.fetchedAt > JWKS_TTL_MS) entry = await loadKeys(team);
    let key = entry.keys.get(kid);
    if (!key && now() - lastForcedRefetch >= JWKS_MIN_REFETCH_MS) {
      lastForcedRefetch = now();
      entry = await loadKeys(team);
      key = entry.keys.get(kid);
    }
    if (!key) throw new AccessError("unknown signing key", 403);
    return key;
  }

  /** Verify a token and return its claims; throws AccessError. */
  async function verify(token: string, teamDomain: string, aud: string): Promise<AccessClaims> {
    const team = normalizeTeamDomain(teamDomain);
    const parts = token.split(".");
    if (parts.length !== 3) throw new AccessError("malformed token", 403);
    const [h, p, s] = parts as [string, string, string];
    let header: unknown;
    let payload: unknown;
    try {
      header = decodeJsonPart(h);
      payload = decodeJsonPart(p);
    } catch {
      throw new AccessError("malformed token", 403);
    }
    if (!isRecord(header) || header.alg !== "RS256" || typeof header.kid !== "string") {
      throw new AccessError("unsupported token header", 403);
    }
    if (!isRecord(payload)) throw new AccessError("malformed token", 403);
    const key = await keyFor(team, header.kid);
    let sig: Uint8Array<ArrayBuffer>;
    try {
      sig = base64UrlToBytes(s);
    } catch {
      throw new AccessError("malformed token", 403);
    }
    const ok = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      sig,
      new TextEncoder().encode(`${h}.${p}`),
    );
    if (!ok) throw new AccessError("bad signature", 403);

    const claims = payload as AccessClaims;
    const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!auds.includes(aud)) throw new AccessError("wrong audience", 403);
    if (claims.iss !== `https://${team}`) throw new AccessError("wrong issuer", 403);
    const nowS = now() / 1000;
    if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_S < nowS) {
      throw new AccessError("token expired", 403);
    }
    if (typeof claims.nbf === "number" && claims.nbf - CLOCK_SKEW_S > nowS) {
      throw new AccessError("token not yet valid", 403);
    }
    return claims;
  }

  return { verify };
}

export type AccessVerifier = ReturnType<typeof createAccessVerifier>;

function cookieValue(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return undefined;
}

/**
 * Who Access let in. A person is known by the JWT `email` claim only (never by domain or
 * identity provider); a token without an email but with a `common_name` is a service token.
 */
export type AccessIdentity =
  | { kind: "human"; email: string }
  | { kind: "service"; clientId: string }
  | { kind: "dev" }
  | { kind: "none" };

export function identityOf(claims: AccessClaims): AccessIdentity {
  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (email) return { kind: "human", email };
  const cn = typeof claims.common_name === "string" ? claims.common_name.trim() : "";
  if (cn) return { kind: "service", clientId: cn };
  return { kind: "none" };
}

/** Hono middleware: requires a valid Access JWT; sets `identity` and `userEmail`. */
export function accessAuth(verifier: AccessVerifier): MiddlewareHandler<HonoEnv> {
  return async (c, next) => {
    const team = c.env.ACCESS_TEAM_DOMAIN?.trim();
    if (!team) {
      const host = new URL(c.req.url).hostname;
      if (LOCAL_HOSTS.has(host) || LOCAL_HOSTS.has(`[${host}]`)) {
        c.set("userEmail", DEV_USER);
        c.set("identity", { kind: "dev" });
        await next();
        return;
      }
      return c.json({ error: "Cloudflare Access is not configured" }, 403);
    }
    const aud = c.env.ACCESS_AUD?.trim();
    if (!aud) return c.json({ error: "Cloudflare Access is not configured" }, 403);

    const token =
      c.req.header("Cf-Access-Jwt-Assertion") ??
      cookieValue(c.req.header("Cookie"), "CF_Authorization");
    if (!token) return c.json({ error: "authentication required" }, 401);
    let claims: AccessClaims;
    try {
      claims = await verifier.verify(token, team, aud);
    } catch (err) {
      if (err instanceof AccessError) return c.json({ error: err.message }, err.status);
      throw err;
    }
    c.set("userEmail", claims.email ?? claims.common_name ?? claims.sub ?? "unknown");
    c.set("identity", identityOf(claims));
    await next();
  };
}
