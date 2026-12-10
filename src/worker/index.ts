import { createApp } from "./app.ts";
import { placeholderDeps } from "./deps.placeholder.ts";

// Wiring point: replace placeholderDeps with the real engine, integrations and builtin
// templates once those modules are merged.
const app = createApp(placeholderDeps);

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
