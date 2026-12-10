import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  apiRequest,
  ApiRequestError,
  errorMessage,
  isAccountFull,
  parseErrorBody,
  SESSION_EXPIRED,
} from "./api-client.ts";

describe("parseErrorBody", () => {
  it("keeps a well-formed ApiError", () => {
    expect(parseErrorBody(409, "Conflict", '{"error":"Account is in use"}')).toEqual({
      error: "Account is in use",
    });
  });

  it("falls back to the status line for HTML or malformed JSON", () => {
    expect(parseErrorBody(502, "Bad Gateway", "<html>")).toEqual({
      error: "Bad Gateway (HTTP 502)",
    });
    expect(parseErrorBody(500, "", '{"message":"x"}')).toEqual({
      error: "Request failed (HTTP 500)",
    });
  });
});

describe("errorMessage", () => {
  it("prefers the API error text", () => {
    expect(errorMessage(new ApiRequestError(400, { error: "Name is required" }))).toBe(
      "Name is required",
    );
    expect(errorMessage(new TypeError("Failed to fetch"))).toBe("Failed to fetch");
    expect(errorMessage("nope")).toBe("Something went wrong");
  });
});

describe("isAccountFull", () => {
  it("is true only for a 409 from the API", () => {
    expect(isAccountFull(new ApiRequestError(409, { error: "Shared is full (2/2 addons)." }))).toBe(
      true,
    );
    expect(isAccountFull(new ApiRequestError(400, { error: "bad" }))).toBe(false);
    expect(isAccountFull(new Error("409"))).toBe(false);
  });
});

describe("apiRequest", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends JSON and parses the response", async () => {
    const fetchMock = vi.fn(async () => new Response('{"id":"a1"}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(apiRequest("POST", "/api/addons", { recipient: "Alice" })).resolves.toEqual({
      id: "a1",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/addons",
      expect.objectContaining({ method: "POST", body: '{"recipient":"Alice"}' }),
    );
  });

  it("throws ApiRequestError with the server's message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('{"error":"Account is in use"}', { status: 409 })),
    );
    const error: unknown = await apiRequest("DELETE", "/api/accounts/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect((error as ApiRequestError).status).toBe(409);
    expect((error as ApiRequestError).message).toBe("Account is in use");
  });

  it("reports an expired Access session on 401", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 401 })),
    );
    await expect(apiRequest("GET", "/api/instance")).rejects.toThrow(SESSION_EXPIRED);
  });
});
