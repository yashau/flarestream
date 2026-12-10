import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { json, mockFetch } from "../sources/fetch-mock.ts";
import {
  fetchJson,
  fetchText,
  fetchWithRetry,
  HttpError,
  parseRetryAfter,
  redactSecrets,
} from "./http.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const SECRET = "sekret-api-key-123456";

describe("fetchJson", () => {
  it("parses JSON and sends accept header", async () => {
    const calls = mockFetch(() => json({ ok: 1 }));
    expect(await fetchJson<{ ok: number }>("https://api.example.com/x")).toEqual({ ok: 1 });
    expect(calls[0]?.headers.get("accept")).toBe("application/json");
  });

  it("retries 429 honouring Retry-After, then succeeds", async () => {
    let n = 0;
    const calls = mockFetch(() =>
      n++ === 0 ? json({}, 429, { "retry-after": "0" }) : json({ ok: true }),
    );
    expect(await fetchJson("https://api.example.com/x", { retryBaseMs: 1 })).toEqual({ ok: true });
    expect(calls).toHaveLength(2);
  });

  it("retries 5xx for GET but not for POST unless retryUnsafe", async () => {
    let calls = mockFetch(() => json({}, 503));
    await expect(
      fetchJson("https://a.example.com/", { retries: 2, retryBaseMs: 1 }),
    ).rejects.toMatchObject({
      status: 503,
    });
    expect(calls).toHaveLength(3);

    calls = mockFetch(() => json({}, 503));
    await expect(
      fetchJson("https://a.example.com/", { method: "POST", retryBaseMs: 1 }),
    ).rejects.toBeInstanceOf(HttpError);
    expect(calls).toHaveLength(1);

    calls = mockFetch(() => json({}, 503));
    await expect(
      fetchJson("https://a.example.com/", {
        method: "POST",
        retryBaseMs: 1,
        retries: 1,
        retryUnsafe: true,
      }),
    ).rejects.toBeInstanceOf(HttpError);
    expect(calls).toHaveLength(2);
  });

  it("gives up immediately when Retry-After exceeds the total wait cap", async () => {
    const calls = mockFetch(() => json({}, 429, { "retry-after": "120" }));
    const err = await fetchJson("https://a.example.com/", { maxRetryWaitMs: 1000 }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 429, retryAfterMs: 120_000 });
    expect(calls).toHaveLength(1);
  });

  it("does not retry 4xx and exposes the parsed error body (not in the message)", async () => {
    const calls = mockFetch(() => json({ error: "bad_token", echo: SECRET }, 401));
    const err = (await fetchJson("https://a.example.com/", { label: "X" }).catch(
      (e: unknown) => e,
    )) as HttpError;
    expect(calls).toHaveLength(1);
    expect(err.status).toBe(401);
    expect(err.body).toEqual({ error: "bad_token", echo: SECRET });
    expect(err.message).toBe("X GET a.example.com: HTTP 401");
  });

  it("never puts URL path, query or secrets in error messages", async () => {
    mockFetch(() => json({}, 500));
    const url = `https://api.example.com/download/passkey-${SECRET}/file.torrent?api_key=${SECRET}&token=${SECRET}`;
    const err = (await fetchJson(url, { retries: 0, label: "TMDB", secrets: [SECRET] }).catch(
      (e: unknown) => e,
    )) as HttpError;
    expect(err.message).not.toContain(SECRET);
    expect(err.message).not.toContain("passkey");
    expect(err.message).not.toContain("api_key");
    expect(err.message).toContain("api.example.com");
  });

  it("times out a hanging request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_, reject) => {
            init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
          }),
      ),
    );
    const err = (await fetchJson("https://slow.example.com/", { timeoutMs: 20, retries: 0 }).catch(
      (e: unknown) => e,
    )) as HttpError;
    expect(err.kind).toBe("timeout");
    expect(err.message).toBe("remote GET slow.example.com: timed out after 20ms");
  });

  it("times out a body that is still streaming (an HttpError, not a raw DOMException)", async () => {
    // headers arrive, then the body stalls until the request's signal fires (as on workerd)
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"data":['));
            init.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
          },
        });
        return new Response(body, { status: 200 });
      }),
    );
    const url = `https://slow.example.com/list?token=${SECRET}`;
    const err = (await fetchJson(url, { timeoutMs: 20, retries: 0, secrets: [SECRET] }).catch(
      (e: unknown) => e,
    )) as HttpError;
    expect(err).toBeInstanceOf(HttpError);
    expect(err.kind).toBe("timeout");
    expect(err.message).toBe("remote GET slow.example.com: timed out reading the response");
  });

  it("reports a body cut off mid-stream as a network error", async () => {
    mockFetch(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.error(new TypeError("Network connection lost."));
            },
          }),
          { status: 200 },
        ),
    );
    await expect(fetchText("https://a.example.com/", { label: "X" })).rejects.toMatchObject({
      kind: "network",
      message: "X GET a.example.com: connection lost reading the response",
    });
  });

  it("reports invalid JSON as a parse error", async () => {
    mockFetch(() => new Response("<html>", { status: 200 }));
    await expect(fetchJson("https://a.example.com/")).rejects.toMatchObject({ kind: "parse" });
  });

  it("stops when the caller signal is aborted", async () => {
    mockFetch(() => json({}));
    const ac = new AbortController();
    ac.abort();
    await expect(fetchJson("https://a.example.com/", { signal: ac.signal })).rejects.toMatchObject({
      kind: "aborted",
    });
  });
});

describe("fetchWithRetry / fetchText", () => {
  it("returns 3xx responses as-is (manual redirects)", async () => {
    const calls = mockFetch(
      () => new Response(null, { status: 302, headers: { location: "magnet:?xt=x" } }),
    );
    const res = await fetchWithRetry("https://a.example.com/", { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(calls[0]?.redirect).toBe("manual");
  });

  it("fetchText returns the body", async () => {
    mockFetch(() => new Response("hello"));
    expect(await fetchText("https://a.example.com/")).toBe("hello");
  });
});

describe("helpers", () => {
  it("parses Retry-After seconds and HTTP dates", () => {
    expect(parseRetryAfter("3")).toBe(3000);
    expect(parseRetryAfter(null)).toBeNull();
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(parseRetryAfter("Thu, 01 Jan 2026 00:00:10 GMT", now)).toBe(10_000);
    expect(parseRetryAfter("soon")).toBeNull();
  });

  it("redacts secrets", () => {
    expect(redactSecrets(`a ${SECRET} b`, [SECRET, undefined, "x"])).toBe("a *** b");
  });
});
