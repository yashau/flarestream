import { describe, expect, it } from "vite-plus/test";
import {
  base64ToBytes,
  bytesToBase64,
  decryptSecret,
  encryptSecret,
  EncryptionKeyError,
  newId,
  newToken,
} from "./crypto.ts";

const KEY_A = bytesToBase64(new Uint8Array(32).fill(7));
const KEY_B = bytesToBase64(new Uint8Array(32).fill(9));

describe("encryptSecret / decryptSecret", () => {
  it("roundtrips and uses a random iv", async () => {
    const a = await encryptSecret("tb_secret_key_123", KEY_A);
    const b = await encryptSecret("tb_secret_key_123", KEY_A);
    expect(a).not.toBe(b);
    expect(a).not.toContain("tb_secret");
    expect(await decryptSecret(a, KEY_A)).toBe("tb_secret_key_123");
    expect(await decryptSecret(b, KEY_A)).toBe("tb_secret_key_123");
  });

  it("detects tampering", async () => {
    const enc = base64ToBytes(await encryptSecret("hello world", KEY_A));
    enc[enc.length - 1] = (enc[enc.length - 1] ?? 0) ^ 1;
    await expect(decryptSecret(bytesToBase64(enc), KEY_A)).rejects.toThrow();
  });

  it("fails with the wrong key", async () => {
    const enc = await encryptSecret("hello world", KEY_A);
    await expect(decryptSecret(enc, KEY_B)).rejects.toThrow();
  });

  it("gives a clear error when the key is missing or has the wrong length", async () => {
    await expect(encryptSecret("x", undefined)).rejects.toThrow(/ENCRYPTION_KEY is not set/);
    await expect(encryptSecret("x", "")).rejects.toBeInstanceOf(EncryptionKeyError);
    const short = bytesToBase64(new Uint8Array(16));
    await expect(encryptSecret("x", short)).rejects.toThrow(/32 bytes \(got 16\)/);
    await expect(encryptSecret("x", "%%%not base64")).rejects.toThrow(/not valid base64/);
  });
});

describe("newToken / newId", () => {
  it("makes 32-byte base64url tokens", () => {
    const t = newToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newToken()).not.toBe(t);
  });

  it("makes uuids", () => {
    expect(newId()).toMatch(/^[0-9a-f-]{36}$/);
  });
});
