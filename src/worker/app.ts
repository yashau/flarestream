/**
 * HTTP app: public addon routes (/u/*) + admin API (/api/*, Cloudflare Access).
 */
import { Hono } from "hono";
import type { ApiError } from "@shared/api.ts";
import { accessAuth, createAccessVerifier } from "./auth/access.ts";
import { currentUser, requireAdmin } from "./auth/users.ts";
import { meRoutes, userRoutes } from "./routes/admin-users.ts";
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
import { warmupRoutes } from "./routes/admin-warmup.ts";
import { defer, type ServerCtx } from "./routes/context.ts";
import { corsHeaders, stremioRoutes } from "./routes/stremio.ts";

/**
 * /api areas only admins reach. Also admin-only, per route: /api/accounts/:id/cleanup*
 * (admin-cleanup.ts), /api/addons/:id/library-mapping and /api/addons/:id/anime-meta
 * (diagnostics). Every other route is per user: rows scoped by owner (routes/ownership.ts).
 */
export const ADMIN_ONLY_AREAS = ["instance", "sources", "diagnostics", "warmup", "users"];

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

  // the first request of a deploy version in this isolate warms that deploy's caches in the
  // background (warmup.ts: one KV read when they are there); POST /api/warmup does it up front
  const warmedVersions = new Set<string>();
  app.use("*", async (c, next) => {
    const warmup = deps.warmup;
    const version = deployVersion(c.env);
    if (warmup && !warmedVersions.has(version)) {
      warmedVersions.add(version);
      const env = c.env;
      defer(c, () => warmup(env));
    }
    await next();
  });

  app.route("/u", stremioRoutes(sc));

  app.use("/api/*", async (c, next) => {
    await next();
    c.res.headers.set("Cache-Control", "no-store");
  });
  // Access proves an identity; the users table decides whether it gets in (auth/users.ts):
  // every /api route below answers the "no access" 403 to an unknown or disabled email
  app.use("/api/*", accessAuth(verifier));
  app.use(
    "/api/*",
    currentUser(
      (env) => sc.repo(env),
      () => sc.now(),
    ),
  );
  // instance-wide areas: admins only (per-user areas scope rows by owner in their routes)
  for (const area of ADMIN_ONLY_AREAS) {
    app.use(`/api/${area}`, requireAdmin);
    app.use(`/api/${area}/*`, requireAdmin);
  }
  app.get("/api/health", (c) => c.json({ ok: true }));
  app.route("/api/me", meRoutes(sc));
  app.route("/api/users", userRoutes(sc, { fetch: opts.accessFetch }));
  app.route("/api/instance", instanceRoutes(sc, { fetch: opts.diagnosticsFetch }));
  app.route("/api/accounts", accountRoutes(sc));
  app.route("/api/accounts", cleanupRoutes(sc));
  app.route("/api/templates", templateRoutes(sc));
  app.route("/api/addons", addonRoutes(sc));
  app.route("/api/addons", browseRoutes(sc));
  app.route("/api/sources", sourceRoutes(sc));
  app.route("/api/diagnostics", diagnosticsRoutes(sc, { fetch: opts.diagnosticsFetch }));
  app.route("/api/warmup", warmupRoutes(sc, { waitMs: opts.warmupWaitMs }));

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
