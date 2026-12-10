import type { ProwlarrConfig } from "../core/types.ts";

/** Auth headers for Prowlarr (+ Cloudflare Access service token when it sits behind Access). */
export function prowlarrHeaders(cfg: ProwlarrConfig): Record<string, string> {
  const headers: Record<string, string> = { "X-Api-Key": cfg.apiKey };
  if (cfg.accessClientId && cfg.accessClientSecret) {
    headers["CF-Access-Client-Id"] = cfg.accessClientId;
    headers["CF-Access-Client-Secret"] = cfg.accessClientSecret;
  }
  return headers;
}

export function prowlarrSecrets(cfg: ProwlarrConfig): string[] {
  return [cfg.apiKey, cfg.accessClientId ?? "", cfg.accessClientSecret ?? ""].filter(Boolean);
}

export function prowlarrBase(cfg: ProwlarrConfig): string {
  return cfg.url.trim().replace(/\/+$/, "");
}
