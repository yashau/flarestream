/** Thin fetch wrapper for the admin REST API (`src/shared/api.ts`). */
import type { ApiError } from "@shared/api.ts";

export class ApiRequestError extends Error {
  readonly status: number;
  readonly body: ApiError;

  constructor(status: number, body: ApiError) {
    super(body.error);
    this.name = "ApiRequestError";
    this.status = status;
    this.body = body;
  }
}

export const SESSION_EXPIRED =
  "Your Cloudflare Access session has expired. Reload the page to sign in again.";

function isApiError(value: unknown): value is ApiError {
  return (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof (value as { error: unknown }).error === "string"
  );
}

/** Turn a non-2xx response body into an ApiError, even when it isn't the JSON we expect. */
export function parseErrorBody(status: number, statusText: string, text: string): ApiError {
  try {
    const parsed: unknown = JSON.parse(text);
    if (isApiError(parsed)) return parsed;
  } catch {
    // not JSON (e.g. an HTML error page): fall through to the status line
  }
  const reason = statusText.trim() || "Request failed";
  return { error: `${reason} (HTTP ${status})` };
}

/** Message for toasts / error states. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) return error.body.error;
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong";
}

/** 409 from addon create/move: the chosen debrid account has no room left. */
export function isAccountFull(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 409;
}

export async function apiRequest<T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<T> {
  const init: RequestInit = {
    method,
    // Access redirects expired sessions to its login page; surface that instead of following it.
    redirect: "manual",
    credentials: "same-origin",
    headers: { accept: "application/json" },
  };
  if (body !== undefined) {
    init.headers = { accept: "application/json", "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(path, init);
  if (res.type === "opaqueredirect" || res.status === 401) {
    throw new ApiRequestError(401, { error: SESSION_EXPIRED });
  }
  const text = await res.text();
  if (!res.ok)
    throw new ApiRequestError(res.status, parseErrorBody(res.status, res.statusText, text));
  return (text === "" ? null : JSON.parse(text)) as T;
}
