/**
 * Encryption of debrid API keys at rest (AES-256-GCM with ENCRYPTION_KEY) and random ids/tokens.
 * Ciphertext format: base64( iv[12] || ciphertext+tag ).
 */

const IV_BYTES = 12;

export class EncryptionKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EncryptionKeyError";
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function base64UrlToBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
  return base64ToBytes(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const keyCache = new Map<string, Promise<CryptoKey>>();

/** Import ENCRYPTION_KEY (base64 of exactly 32 bytes). Throws EncryptionKeyError with a clear message. */
export function importEncryptionKey(secret: string | undefined): Promise<CryptoKey> {
  const value = secret?.trim();
  if (!value) {
    return Promise.reject(
      new EncryptionKeyError("ENCRYPTION_KEY is not set (expected base64 of 32 random bytes)"),
    );
  }
  const cached = keyCache.get(value);
  if (cached) return cached;
  let raw: Uint8Array<ArrayBuffer>;
  try {
    raw = base64ToBytes(value);
  } catch {
    return Promise.reject(new EncryptionKeyError("ENCRYPTION_KEY is not valid base64"));
  }
  if (raw.length !== 32) {
    return Promise.reject(
      new EncryptionKeyError(`ENCRYPTION_KEY must decode to 32 bytes (got ${raw.length})`),
    );
  }
  const key = crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
  keyCache.set(value, key);
  return key;
}

export async function encryptSecret(plain: string, secret: string | undefined): Promise<string> {
  const key = await importEncryptionKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain)),
  );
  const out = new Uint8Array(IV_BYTES + ct.length);
  out.set(iv, 0);
  out.set(ct, IV_BYTES);
  return bytesToBase64(out);
}

/** Throws if the ciphertext was tampered with or the key is wrong. */
export async function decryptSecret(enc: string, secret: string | undefined): Promise<string> {
  const key = await importEncryptionKey(secret);
  const data = base64ToBytes(enc);
  if (data.length <= IV_BYTES) throw new Error("ciphertext too short");
  const iv = data.slice(0, IV_BYTES);
  const ct = data.slice(IV_BYTES);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return new TextDecoder().decode(plain);
}

/** 32 random bytes, base64url (43 chars). Used as the secret addon path token. */
export function newToken(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export function newId(): string {
  return crypto.randomUUID();
}

/** Hex SHA-256 of a string (cache keys, not security-relevant). */
export async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}
