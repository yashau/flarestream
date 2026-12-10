import { Hono } from "hono";
import { beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { bytesToBase64Url } from "../lib/crypto.ts";
import type { AppEnv, HonoEnv } from "../lib/env.ts";
import { accessAuth, createAccessVerifier, DEV_USER, type FetchLike } from "./access.ts";

const TEAM = "myteam.cloudflareaccess.com";
const AUD = "aud-123";
const NOW = 1_800_000_000_000;

let goodKey: CryptoKeyPair;
let otherKey: CryptoKeyPair;
let jwks: { keys: Record<string, unknown>[] };

async function genKey(): Promise<CryptoKeyPair> {
  const k = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  if (!("privateKey" in k)) throw new Error("expected a key pair");
  return k;
}

function b64json(v: unknown): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(v)));
}

async function sign(
  claims: Record<string, unknown>,
  opts: { kid?: string; key?: CryptoKey } = {},
): Promise<string> {
  const head = b64json({ alg: "RS256", kid: opts.kid ?? "k1", typ: "JWT" });
  const body = b64json(claims);
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    opts.key ?? goodKey.privateKey,
    new TextEncoder().encode(`${head}.${body}`),
  );
  return `${head}.${body}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

function validClaims(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    aud: [AUD],
    iss: `https://${TEAM}`,
    exp: NOW / 1000 + 600,
    nbf: NOW / 1000 - 10,
    email: "owner@example.com",
    ...over,
  };
}

beforeAll(async () => {
  goodKey = await genKey();
  otherKey = await genKey();
  const pub = await crypto.subtle.exportKey("jwk", goodKey.publicKey);
  if (pub instanceof ArrayBuffer) throw new Error("expected a JWK");
  jwks = { keys: [{ kty: pub.kty, n: pub.n, e: pub.e, kid: "k1" }] };
});

function setup(envOver: Partial<AppEnv> = {}) {
  const fetchMock = vi.fn<FetchLike>(async () => Response.json(jwks));
  const verifier = createAccessVerifier({ fetch: fetchMock, now: () => NOW });
  const app = new Hono<HonoEnv>();
  app.use("/api/*", accessAuth(verifier));
  app.get("/api/me", (c) => c.json({ user: c.get("userEmail") }));
  const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ...envOver } as AppEnv;
  const call = (headers: Record<string, string> = {}, host = "https://flare.example.com") =>
    app.request(`${host}/api/me`, { headers }, env);
  return { call, fetchMock };
}

describe("accessAuth", () => {
  it("accepts a valid token from the header and exposes the email", async () => {
    const { call, fetchMock } = setup();
    const res = await call({ "Cf-Access-Jwt-Assertion": await sign(validClaims()) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user: "owner@example.com" });
    expect(fetchMock).toHaveBeenCalledWith(`https://${TEAM}/cdn-cgi/access/certs`);
    // keys are cached
    await call({ "Cf-Access-Jwt-Assertion": await sign(validClaims()) });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("accepts the CF_Authorization cookie", async () => {
    const { call } = setup();
    const res = await call({ Cookie: `a=b; CF_Authorization=${await sign(validClaims())}` });
    expect(res.status).toBe(200);
  });

  it("rejects a missing token with 401", async () => {
    const { call } = setup();
    expect((await call()).status).toBe(401);
  });

  it("rejects the wrong audience", async () => {
    const { call } = setup();
    const res = await call({ "Cf-Access-Jwt-Assertion": await sign(validClaims({ aud: ["x"] })) });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "wrong audience" });
  });

  it("rejects the wrong issuer", async () => {
    const { call } = setup();
    const token = await sign(validClaims({ iss: "https://evil.cloudflareaccess.com" }));
    const res = await call({ "Cf-Access-Jwt-Assertion": token });
    expect(await res.json()).toEqual({ error: "wrong issuer" });
  });

  it("rejects an expired token (beyond skew) and a not-yet-valid one", async () => {
    const { call } = setup();
    const expired = await sign(validClaims({ exp: NOW / 1000 - 120 }));
    const r1 = await call({ "Cf-Access-Jwt-Assertion": expired });
    expect(r1.status).toBe(403);
    expect(await r1.json()).toEqual({ error: "token expired" });
    const withinSkew = await sign(validClaims({ exp: NOW / 1000 - 30 }));
    expect((await call({ "Cf-Access-Jwt-Assertion": withinSkew })).status).toBe(200);
    const future = await sign(validClaims({ nbf: NOW / 1000 + 600 }));
    expect(await (await call({ "Cf-Access-Jwt-Assertion": future })).json()).toEqual({
      error: "token not yet valid",
    });
  });

  it("refetches once on an unknown kid, then rejects", async () => {
    const { call, fetchMock } = setup();
    await call({ "Cf-Access-Jwt-Assertion": await sign(validClaims()) });
    const res = await call({ "Cf-Access-Jwt-Assertion": await sign(validClaims(), { kid: "k9" }) });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "unknown signing key" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // rate-limited: a second unknown kid right away does not refetch again
    await call({ "Cf-Access-Jwt-Assertion": await sign(validClaims(), { kid: "k8" }) });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects a bad signature", async () => {
    const { call } = setup();
    const forged = await sign(validClaims(), { key: otherKey.privateKey });
    const res = await call({ "Cf-Access-Jwt-Assertion": forged });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "bad signature" });
  });

  it("rejects garbage tokens", async () => {
    const { call } = setup();
    expect((await call({ "Cf-Access-Jwt-Assertion": "a.b" })).status).toBe(403);
    expect((await call({ "Cf-Access-Jwt-Assertion": "!!.??.zz" })).status).toBe(403);
  });

  it("bypasses only on localhost when ACCESS_TEAM_DOMAIN is unset", async () => {
    const { call, fetchMock } = setup({ ACCESS_TEAM_DOMAIN: "" });
    const local = await call({}, "http://localhost:5173");
    expect(await local.json()).toEqual({ user: DEV_USER });
    expect((await call({}, "http://127.0.0.1:8787")).status).toBe(200);
    expect((await call({}, "https://flare.example.com")).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never bypasses on localhost when Access is configured", async () => {
    const { call } = setup();
    expect((await call({}, "http://localhost:5173")).status).toBe(401);
  });

  it("refuses when the audience secret is missing", async () => {
    const { call } = setup({ ACCESS_AUD: undefined });
    const res = await call({ "Cf-Access-Jwt-Assertion": await sign(validClaims()) });
    expect(res.status).toBe(403);
  });
});
