import { describe, expect, it } from "vite-plus/test";
import { HttpError } from "../lib/http.ts";
import { BadData, expectTitle, runProbes, Skip, type Probe, type ProbeCtx } from "./probe.ts";

const SECRET = "very-secret-key-123";

function probe(run: (ctx: ProbeCtx) => Promise<string>, over: Partial<Probe> = {}): Probe {
  return {
    name: "p",
    label: "P",
    group: "metadata",
    usedFor: "testing",
    hosts: ["api.example.org"],
    key: null,
    run,
    ...over,
  };
}

const answer =
  (body: string, status = 200, headers: Record<string, string> = {}): typeof fetch =>
  async () =>
    new Response(body, { status, headers });

const titleProbe = probe(async (ctx) => {
  const body = await ctx.json<{ title?: string }>(
    `https://api.example.org/movie/1?api_key=${SECRET}`,
  );
  return expectTitle(body.title, "The Shawshank Redemption");
});

async function one(p: Probe, doFetch: typeof fetch, timeoutMs = 1_000) {
  const { checks } = await runProbes([p], { fetch: doFetch, timeoutMs });
  const check = checks[0];
  if (!check) throw new Error("no check");
  return check;
}

describe("runProbes verdicts", () => {
  it("ok when the answer holds the expected title", async () => {
    const c = await one(titleProbe, answer(JSON.stringify({ title: "The Shawshank Redemption" })));
    expect(c).toMatchObject({
      name: "p",
      verdict: "ok",
      httpStatus: 200,
      detail: "found The Shawshank Redemption",
      keyConfigured: null,
    });
  });

  it.each([403, 429, 451])("blocked on HTTP %i", async (status) => {
    const c = await one(titleProbe, answer("nope", status));
    expect(c).toMatchObject({ verdict: "blocked", httpStatus: status });
  });

  it("blocked on a challenge page, even with status 200", async () => {
    const page =
      "<html><title>Just a moment...</title><script src='/cdn-cgi/challenge-platform/x'>";
    expect((await one(titleProbe, answer(page))).verdict).toBe("blocked");
    const c = await one(titleProbe, answer("{}", 503, { "cf-mitigated": "challenge" }));
    expect(c).toMatchObject({ verdict: "blocked", httpStatus: 503 });
  });

  it("an ordinary page with Cloudflare's bot-detection script is not a challenge", async () => {
    const page =
      "<html><title>Rutor</title><table></table><script src='/cdn-cgi/challenge-platform/scripts/jsd/main.js'></script>";
    const htmlProbe = probe(
      async (ctx) => `${(await ctx.text("https://api.example.org/")).length} bytes`,
    );
    expect((await one(htmlProbe, answer(page))).verdict).toBe("ok");
  });

  it("bad-data on a wrong title, a non-JSON answer or a BadData throw", async () => {
    const wrong = await one(titleProbe, answer(JSON.stringify({ title: "Another Film" })));
    expect(wrong).toMatchObject({ verdict: "bad-data", httpStatus: 200 });
    expect((await one(titleProbe, answer("<html>hi</html>"))).verdict).toBe("bad-data");
    const thrown = await one(
      probe(async () => {
        throw new BadData("empty list");
      }),
      answer(""),
    );
    expect(thrown).toMatchObject({ verdict: "bad-data", detail: "empty list" });
  });

  it("timeout when nothing answers within the limit, and the request is aborted", async () => {
    let aborted = false;
    const hang: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    const c = await one(titleProbe, hang, 20);
    expect(c).toMatchObject({ verdict: "timeout", httpStatus: null });
    expect(aborted).toBe(true);
  });

  it("error on other statuses, rejected keys and network failures", async () => {
    expect(await one(titleProbe, answer("x", 500))).toMatchObject({
      verdict: "error",
      detail: "HTTP 500",
    });
    expect(await one(titleProbe, answer("x", 401))).toMatchObject({
      verdict: "error",
      detail: "key rejected (HTTP 401)",
    });
    const down: typeof fetch = async () => {
      throw new TypeError(`connect failed to https://api.example.org/?api_key=${SECRET}`);
    };
    expect(await one(titleProbe, down)).toMatchObject({
      verdict: "error",
      detail: "network error",
    });
  });

  it("classifies errors from code that uses lib/http.ts", async () => {
    const throwing = (err: Error) =>
      probe(async () => {
        throw err;
      });
    const cases: [Error, string][] = [
      [new HttpError("x", { kind: "status", status: 403 }), "blocked"],
      [new HttpError("x", { kind: "timeout" }), "timeout"],
      [new HttpError("x", { kind: "parse", status: 200 }), "bad-data"],
      [new HttpError("x", { kind: "network" }), "error"],
      [new Skip("no account"), "skipped"],
    ];
    for (const [err, verdict] of cases) {
      expect((await one(throwing(err), answer(""))).verdict).toBe(verdict);
    }
  });

  it("skips a check whose key is missing without a request", async () => {
    let calls = 0;
    const counting: typeof fetch = async () => {
      calls++;
      return new Response("{}");
    };
    const c = await one({ ...titleProbe, key: false }, counting);
    expect(c).toMatchObject({
      verdict: "skipped",
      keyConfigured: false,
      detail: "no key configured",
    });
    expect(calls).toBe(0);
  });

  it("never puts a key or URL into the report", async () => {
    const leaky: typeof fetch = async () =>
      new Response(`error: bad key ${SECRET} for https://api.example.org/`, { status: 502 });
    const c = await one(titleProbe, leaky);
    expect(JSON.stringify(c)).not.toContain(SECRET);
    expect(JSON.stringify(c)).not.toContain("api.example.org");
  });
});

describe("runProbes limits", () => {
  it("stops at the subrequest budget and counts what it used", async () => {
    const probes = [1, 2, 3].map((n) => ({ ...titleProbe, name: `p${n}` }));
    const ok = answer(JSON.stringify({ title: "The Shawshank Redemption" }));
    const run = await runProbes(probes, { fetch: ok, maxSubrequests: 2, concurrency: 1 });
    expect(run.subrequests).toBe(2);
    expect(run.checks.map((c) => c.verdict)).toEqual(["ok", "ok", "skipped"]);
    expect(run.checks[2]?.detail).toBe("subrequest budget used up");
  });

  it("runs at most `concurrency` checks at once and keeps the input order", async () => {
    let active = 0;
    let peak = 0;
    const slow: typeof fetch = async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return new Response(JSON.stringify({ title: "The Shawshank Redemption" }));
    };
    const probes = Array.from({ length: 8 }, (_, i) => ({ ...titleProbe, name: `p${i}` }));
    const run = await runProbes(probes, { fetch: slow, concurrency: 3 });
    expect(peak).toBeLessThanOrEqual(3);
    expect(run.checks.map((c) => c.name)).toEqual(probes.map((p) => p.name));
  });
});
