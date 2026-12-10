/**
 * Test-only: the app behind a real Cloudflare Access check (a generated signing key served as
 * the team's JWKS), so requests can come from a person's email or a service token.
 */
import type { UserRole } from "@shared/api.ts";
import type { MemoryRepo } from "../db/memory-repo.ts";
import type { UserRecord } from "../db/user-store.ts";
import { bytesToBase64Url } from "../lib/crypto.ts";
import type { FetchLike } from "../auth/access.ts";
import type { AppEnv } from "../lib/env.ts";
import { DEFAULT_FILTERS } from "@shared/filters.ts";
import { BOOTSTRAP_USER_ID } from "../db/user-store.ts";
import { harness, seedAccount, seedAddon, T0 } from "./test-fakes.ts";

export const TEAM = "team.cloudflareaccess.com";
export const AUD = "aud-users-test";
export const HOST = "https://flare.example.com";

const key = (await crypto.subtle.generateKey(
  {
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  },
  true,
  ["sign", "verify"],
)) as CryptoKeyPair;
const pub = await crypto.subtle.exportKey("jwk", key.publicKey);
if (pub instanceof ArrayBuffer) throw new Error("expected a JWK");
const JWKS = { keys: [{ kty: pub.kty, n: pub.n, e: pub.e, kid: "k1" }] };

const b64json = (v: unknown) => bytesToBase64Url(new TextEncoder().encode(JSON.stringify(v)));

/** An Access JWT for the harness clock (T0) with these identity claims. */
export async function accessToken(claims: Record<string, unknown>): Promise<string> {
  const head = b64json({ alg: "RS256", kid: "k1", typ: "JWT" });
  const body = b64json({
    aud: [AUD],
    iss: `https://${TEAM}`,
    exp: T0 / 1000 + 600,
    nbf: T0 / 1000 - 10,
    ...claims,
  });
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key.privateKey,
    new TextEncoder().encode(`${head}.${body}`),
  );
  return `${head}.${body}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

/** who a request comes from: a person's email, or an Access service token */
export type Who = string | { service: string };

/** stands in for the Cloudflare API unless a test passes its own fake */
const noNetwork = async () => new Response("no network in tests", { status: 503 });

export function usersHarness(env: Partial<AppEnv> = {}, accessFetch: FetchLike = noNetwork) {
  const h = harness({
    env: { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ...env },
    jwksFetch: async () => Response.json(JWKS),
    // provider checks (instance test, diagnostics) never reach the network here
    diagnosticsFetch: noNetwork,
    accessFetch,
    warmupWaitMs: 0,
  });
  /** a request as `who` through Access */
  const as = async (who: Who, path: string, init: RequestInit = {}) => {
    const claims = typeof who === "string" ? { email: who } : { common_name: who.service };
    const headers = new Headers(init.headers);
    headers.set("Cf-Access-Jwt-Assertion", await accessToken(claims));
    return h.call(path, { ...init, headers }, HOST);
  };
  return { ...h, as };
}

/** Insert a user directly (default: an enabled "user"). */
export async function seedUser(
  repo: MemoryRepo,
  id: string,
  email: string | null,
  role: UserRole = "user",
  over: Partial<UserRecord> = {},
): Promise<UserRecord> {
  const at = new Date(T0).toISOString();
  const rec: UserRecord = {
    id,
    email,
    nickname: "",
    role,
    disabled: false,
    createdAt: at,
    updatedAt: at,
    ...over,
  };
  await repo.insertUser(rec);
  return rec;
}

/** the value, or a test failure when it is missing */
export function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("missing test fixture");
  return v;
}

export const ADMIN = "admin@example.com";
export const ALICE = "alice@example.com";
export const BOB = "bob@example.com";
export const UNKNOWN = "nobody@example.net";
export const SERVICE: Who = { service: "ci.access" };

const OWNED: [string, string][] = [
  ["admin", BOOTSTRAP_USER_ID],
  ["a", "u-a"],
  ["b", "u-b"],
];

/**
 * The admin (the claimed bootstrap row) plus users Alice (u-a) and Bob (u-b), each with an
 * account (acc-admin / acc-a / acc-b), a template (t-admin / t-a / t-b) and, for Alice and
 * Bob, an addon on their own account (addon-a / addon-b).
 */
export async function world(env: Partial<AppEnv> = {}, accessFetch?: FetchLike) {
  const h = usersHarness(env, accessFetch);
  const at = new Date(T0).toISOString();
  await h.repo.claimBootstrap(ADMIN, at, "configured");
  await seedUser(h.repo, "u-a", ALICE, "user", { nickname: "Alice" });
  await seedUser(h.repo, "u-b", BOB, "user", { nickname: "Bob" });
  for (const [suffix, owner] of OWNED) {
    await seedAccount(h.repo, { id: `acc-${suffix}`, name: `acc-${suffix}`, ownerUserId: owner });
    await h.repo.insertTemplate({
      id: `t-${suffix}`,
      name: `t-${suffix}`,
      description: "",
      filters: DEFAULT_FILTERS,
      createdAt: at,
      updatedAt: at,
      ownerUserId: owner,
      isDefault: false,
    });
  }
  const addonA = await seedAddon(h.repo, {
    id: "addon-a",
    token: "tok_alice_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    debridAccountId: "acc-a",
    ownerUserId: "u-a",
  });
  const addonB = await seedAddon(h.repo, {
    id: "addon-b",
    token: "tok_bob_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    debridAccountId: "acc-b",
    ownerUserId: "u-b",
  });
  return { ...h, addonA, addonB };
}
