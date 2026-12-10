import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "flarestream",
    compatibilityDate: "2026-12-01",
    entrypoint,
    assets: {
      notFoundHandling: "single-page-application",
      // Addon (/u/*) and admin API (/api/*) are handled by the Worker; everything else is the SPA.
      runWorkerFirst: ["/api/*", "/u/*"],
    },
    observability: { enabled: true },
    env: {
      DB: bindings.d1({ name: "flarestream" }),
      CACHE: bindings.kv(),
      // Cloudflare Access (admin gate). Team domain like "myteam.cloudflareaccess.com".
      ACCESS_TEAM_DOMAIN: bindings.secret(),
      ACCESS_AUD: bindings.secret(),
      // 32 random bytes, base64. Encrypts debrid API keys at rest in D1.
      ENCRYPTION_KEY: bindings.secret(),
      // Instance-wide integrations: one key each.
      TMDB_API_KEY: bindings.secret(),
      IMDB_API_KEY: bindings.secret(),
      PROWLARR_URL: bindings.secret(),
      PROWLARR_API_KEY: bindings.secret(),
      // Optional: Access service token if Prowlarr sits behind a Cloudflare Tunnel + Access.
      PROWLARR_ACCESS_CLIENT_ID: bindings.secret(),
      PROWLARR_ACCESS_CLIENT_SECRET: bindings.secret(),
    },
  },
});
