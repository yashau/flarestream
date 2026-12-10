/** Short labels for the Devices list (addon detail page). Pure. */
import type { AddonDevice } from "@shared/api.ts";

/** first match wins: apps and players before the browsers whose tokens they also carry */
const APPS: [RegExp, string][] = [
  [/nuvio/i, "Nuvio"],
  [/stremio/i, "Stremio"],
  [/kodi/i, "Kodi"],
  [/\bvlc\b|libvlc/i, "VLC"],
  [/\bmpv\b/i, "mpv"],
  [/infuse/i, "Infuse"],
  [/exoplayer/i, "ExoPlayer"],
  [/applecoremedia/i, "Apple media player"],
  [/\blavf\b/i, "FFmpeg"],
  [/okhttp/i, "Android app"],
  [/cfnetwork/i, "Apple app"],
  [/electron/i, "Desktop app"],
  [/\bedg(e|a|ios)?\//i, "Edge"],
  [/firefox|fxios/i, "Firefox"],
  [/chrome|crios|chromium/i, "Chrome"],
  [/safari/i, "Safari"],
  [/curl|wget|python|go-http|\bnode\b/i, "Script"],
];

const SYSTEMS: [RegExp, string][] = [
  [/tizen|web0s|webos|smart-?tv|bravia|android ?tv|\baft[a-z]|\bshield\b/i, "TV"],
  [/android/i, "Android"],
  [/iphone|ipad|ios\b/i, "iOS"],
  [/apple ?tv|tvos/i, "Apple TV"],
  [/mac ?os|macintosh|darwin/i, "macOS"],
  [/windows/i, "Windows"],
  [/linux|x11/i, "Linux"],
];

const find = (ua: string, table: [RegExp, string][]) => table.find(([re]) => re.test(ua))?.[1];

/** "Stremio · Android", "VLC", "Chrome · Windows"; "Unknown" without a User-Agent. */
export function deviceApp(userAgent: string | null): string {
  const ua = userAgent?.trim();
  if (!ua) return "Unknown";
  const app = find(ua, APPS) ?? ((ua.split(/[\s/;(]/)[0] ?? "").slice(0, 24) || "Unknown");
  const os = find(ua, SYSTEMS);
  return os && os !== app ? `${app} · ${os}` : app;
}

/** "Amsterdam, NL", "NL" or "Unknown". */
export function deviceLocation(d: Pick<AddonDevice, "city" | "country">): string {
  return [d.city, d.country].filter(Boolean).join(", ") || "Unknown";
}
