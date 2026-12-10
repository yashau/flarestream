/**
 * HTTP app: public addon routes (/u/*) + admin API (/api/*, Cloudflare Access).
 */
import { Hono } from "hono";
import type { ApiError } from "@shared/api.ts";
import { accessAuth, createAccessVerifier } from "./auth/access.ts";
import { D1Repo } from "./db/d1-repo.ts";
import type { AppDeps, AppOptions } from "./deps.ts";
import { deployScoped, deployScopedEdge } from "./lib/deploy-cache.ts";
import { defaultEdgeCache } from "./lib/edge-cache.ts";
import { deployVersion, errorMessage, redact, type HonoEnv } from "./lib/env.ts";
import { addonRoutes } from "./routes/admin-addons.ts";
import { browseRoutes } from "./routes/admin-browse.ts";
import { cleanupRoutes } from "./routes/admin-cleanup.ts";
import { diagnosticsRoutes } from "./routes/admin-diagnostics.ts";
import { instanceRoutes } from "./routes/admin-instance.ts";
import { accountRoutes, templateRoutes } from "./routes/admin-library.ts";
import { sourceRoutes } from "./routes/admin-sources.ts";
import type { ServerCtx } from "./routes/context.ts";
import { corsHeaders, stremioRoutes } from "./routes/stremio.ts";

export function createApp(deps: AppDeps, opts: AppOptions = {}) {
  const edgeCache = opts.edgeCache ?? defaultEdgeCache;
  const sc: ServerCtx = {
    deps,
    repo: opts.repo ?? ((env) => new D1Repo(env.DB)),
    now: opts.now ?? (() => Date.now()),
    edgeCache: (env) => deployScopedEdge(edgeCache(), deployVersion(env)),
  };
  const verifier = createAccessVerifier({
    ...(opts.jwksFetch ? { fetch: opts.jwksFetch } : {}),
    now: () => sc.now(),
  });

  const app = new Hono<HonoEnv>();

  // every cache lives for one deploy (lib/deploy-cache.ts): the one place a request's env is scoped
  app.use("*", async (c, next) => {
    c.env = deployScoped(c.env);
    await next();
  });

  app.route("/u", stremioRoutes(sc));

  app.use("/api/*", accessAuth(verifier));
  app.use("/api/*", async (c, next) => {
    await next();
    c.res.headers.set("Cache-Control", "no-store");
  });
  app.get("/api/health", (c) => c.json({ ok: true }));
  app.route("/api/instance", instanceRoutes(sc));
  app.route("/api/accounts", accountRoutes(sc));
  app.route("/api/accounts", cleanupRoutes(sc));
  app.route("/api/templates", templateRoutes(sc));
  app.route("/api/addons", addonRoutes(sc));
  app.route("/api/addons", browseRoutes(sc));
  app.route("/api/sources", sourceRoutes(sc));
  app.route("/api/diagnostics", diagnosticsRoutes(sc, { fetch: opts.diagnosticsFetch }));

  app.notFound((c) => {
    const body: ApiError = { error: "not found" };
    const res = c.json(body, 404);
    if (new URL(c.req.url).pathname.startsWith("/u/")) corsHeaders(res.headers);
    return res;
  });

  app.onError((err, c) => {
    console.error("unhandled error:", redact(errorMessage(err), c.env));
    const body: ApiError = { error: "internal error" };
    const res = c.json(body, 500);
    if (new URL(c.req.url).pathname.startsWith("/u/")) corsHeaders(res.headers);
    return res;
  });

  return app;
}

export type App = ReturnType<typeof createApp>;
