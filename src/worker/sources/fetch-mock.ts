/**
 * Test-only helper: replaces global fetch with a router over recorded calls.
 * No real network is ever touched; unmatched requests fail loudly.
 */
import { vi } from "vite-plus/test";

export interface RecordedRequest {
  url: URL;
  method: string;
  headers: Headers;
  body: string | null;
  redirect: string | undefined;
}

export type Handler = (req: RecordedRequest) => Response | Promise<Response>;

export function mockFetch(handler: Handler): RecordedRequest[] {
  const calls: RecordedRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      const body = init?.body;
      const rec: RecordedRequest = {
        url,
        method: (init?.method ?? "GET").toUpperCase(),
        headers: new Headers(init?.headers),
        body:
          body == null
            ? null
            : typeof body === "string"
              ? body
              : body instanceof URLSearchParams
                ? body.toString()
                : "[binary body]",
        redirect: init?.redirect,
      };
      calls.push(rec);
      return handler(rec);
    }),
  );
  return calls;
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export function notFound(req: RecordedRequest): Response {
  throw new Error(`unexpected request: ${req.method} ${req.url.origin}${req.url.pathname}`);
}

export function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value;
}

/** In-memory KVNamespace stand-in (get "json" / put / delete only). */
export function memoryKv(): KVNamespace & { store: Map<string, string> } {
  const store = new Map<string, string>();
  const kv = {
    store,
    async get(key: string, type?: unknown) {
      const v = store.get(key);
      if (v === undefined) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
  return kv as unknown as KVNamespace & { store: Map<string, string> };
}
