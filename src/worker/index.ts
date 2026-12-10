import { BUILTIN_TEMPLATES } from "@shared/presets.ts";
import { createApp } from "./app.ts";
import { D1Repo } from "./db/d1-repo.ts";
import { engine } from "./engine/index.ts";
import { integrations } from "./integrations.ts";
import { runScheduled } from "./scheduled.ts";
import { runWarmup } from "./warmup.ts";

const app = createApp({
  engine,
  integrations,
  builtinTemplates: BUILTIN_TEMPLATES,
  warmup: runWarmup,
});

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    return app.fetch(request, env, ctx);
  },
  /** cron triggers (cloudflare.config.ts): deploy warm-up, daily retention, frequent source imports */
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    const repo = new D1Repo(env.DB);
    const at = controller.scheduledTime;
    ctx.waitUntil(runScheduled(controller.cron, env, repo, at, undefined, undefined, runWarmup));
  },
} satisfies ExportedHandler<Env>;
