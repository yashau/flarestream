import { BUILTIN_TEMPLATES } from "@shared/presets.ts";
import { createApp } from "./app.ts";
import { D1Repo } from "./db/d1-repo.ts";
import { engine } from "./engine/index.ts";
import { integrations } from "./integrations.ts";
import { runScheduled } from "./scheduled.ts";

const app = createApp({ engine, integrations, builtinTemplates: BUILTIN_TEMPLATES });

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    return app.fetch(request, env, ctx);
  },
  /** cron triggers (cloudflare.config.ts): daily retention, frequent source imports */
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    ctx.waitUntil(runScheduled(controller.cron, env, new D1Repo(env.DB), controller.scheduledTime));
  },
} satisfies ExportedHandler<Env>;
