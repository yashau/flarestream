# FlareStream — agent instructions

Private, multi-user Stremio/Nuvio addon on a single Cloudflare Worker. Admin UI is gated by
Cloudflare Access; per-person addons live under `/u/<token>/…` (Access bypass, token is the secret).

## Toolchain (pinned via mise — never use globally installed tools)

- `mise install` then prefix commands with `mise exec --` (node 26.15.0 LTS, pnpm 12.28.0, vp 1.10.0, cf 1.0.0).
- Cloudflare CLI is `cf` (NOT wrangler). Config is `cloudflare.config.ts` (`cf/config`). Types: `pnpm exec cf workers types` → `.cloudflare/types`.
- Vite+ (`vp`): `vp check` (fmt+lint+types), `vp test`, `vp build`. Import from `vite-plus` / `vite-plus/test`, not `vite`/`vitest`.
- Exact versions only (`savePrefix: ""`). Add deps with `pnpm add <pkg>@<exact>`.

## Gate (pre-commit hook runs it; never `--no-verify`)

`mise exec -- pnpm run check` = `vp check` + `scripts/check-loc.mjs`.
**Hard limit: 1000 lines per file.** Split modules before you hit it.

## Layout

- `src/shared/` — contracts shared by Worker + UI (`filters.ts`, `api.ts`). Extend additively.
- `src/worker/core/types.ts` — internal Worker contracts (meta → sources → engine → debrid → routes).
- `src/worker/` — Hono v5 app. `src/web/` — React + TanStack Router/Query/Form admin SPA.
- `src/web/components/ui/` — shadcn registry components (style `base-nova`, Base UI). **Never edit these.**
  Add more with `pnpm exec shadcn add <name>`; compose in `src/web/components/`.
- `migrations/` — D1 SQL migrations. Apply with `mise run db-migrate-local` (local state for
  `cf dev`) or `mise run db-migrate` (deployed database). `cf d1 migrations apply` only takes a
  database UUID, so `scripts/d1-migrate.mjs` supplies it: locally the fixed `LOCAL_D1_ID` that
  `cloudflare.config.ts` pins in development mode, remotely the UUID of the database named
  `D1_NAME` (found with `cf d1 list`; pass `--id <uuid>` to skip the lookup).

## Conventions

- Tests: `*.test.ts` next to the module, `import { describe, it, expect } from "vite-plus/test"`.
- Worker code must run on workerd: Web APIs only (fetch, crypto.subtle), no Node built-ins.
- Secrets never in URLs or logs, except the TorBox download link handed to the player, which
  TorBox signs with the account token (owner decision). Debrid keys are encrypted at rest
  (AES-GCM, `ENCRYPTION_KEY`).
