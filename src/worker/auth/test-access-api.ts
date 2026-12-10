/**
 * Test-only: a fake Cloudflare API serving one reusable Access policy (GET / PUT), so the
 * Access sync is tested without the network. Only imported by *.test.ts files.
 */
import type { AppEnv } from "../lib/env.ts";

export const ACCOUNT = "acct-0123";
export const POLICY = "pol-4567";
export const API_TOKEN = "cf-access-token-very-secret-0001";
export const POLICY_URL = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/access/policies/${POLICY}`;

/** the three settings that turn the sync on */
export const SYNC_ENV: Partial<AppEnv> = {
  CF_ACCESS_API_TOKEN: API_TOKEN,
  CF_ACCOUNT_ID: ACCOUNT,
  ACCESS_POLICY_ID: POLICY,
};

export interface FakeCall {
  method: string;
  url: string;
  auth: string | null;
  body: unknown;
}

const emailRule = (email: string) => ({ email: { email } });

export class FakeAccessApi {
  policy: Record<string, unknown> = {
    id: POLICY,
    name: "FlareStream admins",
    decision: "allow",
    include: [emailRule("old@example.com")],
    exclude: [],
    require: [{ login_method: { id: "login-method-1" } }],
    session_duration: "24h",
    reusable: true,
    app_count: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  calls: FakeCall[] = [];
  /** answer every call with this instead (status, Cloudflare error envelope) */
  failWith: { status: number; message: string } | null = null;
  /** never answer (until the caller's signal aborts) */
  hang = false;

  fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    this.calls.push({ method, url: input, auth: headers.get("Authorization"), body });
    if (this.hang) {
      return new Promise<Response>((_, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    }
    if (this.failWith) {
      return Response.json(
        {
          success: false,
          errors: [{ code: 10000, message: this.failWith.message }],
          messages: [],
          result: null,
        },
        { status: this.failWith.status },
      );
    }
    if (input !== POLICY_URL || headers.get("Authorization") !== `Bearer ${API_TOKEN}`) {
      return Response.json(
        { success: false, errors: [{ code: 7003, message: "no route" }] },
        {
          status: 404,
        },
      );
    }
    if (method === "PUT") {
      this.policy = {
        ...(body as Record<string, unknown>),
        id: POLICY,
        reusable: true,
        app_count: 1,
        created_at: this.policy["created_at"],
        updated_at: "2026-12-10T12:00:00Z",
      };
    }
    return Response.json({ success: true, errors: [], messages: [], result: this.policy });
  };

  /** the emails of the policy's include rules, as stored */
  emails(): string[] {
    const include = this.policy["include"] as { email?: { email: string } }[];
    return include.map((r) => r.email?.email ?? JSON.stringify(r));
  }

  puts(): FakeCall[] {
    return this.calls.filter((c) => c.method === "PUT");
  }

  setEmails(emails: string[]): void {
    this.policy["include"] = emails.map(emailRule);
  }
}
