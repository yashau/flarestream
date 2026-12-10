/** Public URLs of an addon, derived from the request origin. */
export interface AddonUrls {
  pageUrl: string;
  manifestUrl: string;
  stremioUrl: string;
}

export function addonUrls(origin: string, token: string): AddonUrls {
  const pageUrl = `${origin}/u/${token}`;
  const manifestUrl = `${pageUrl}/manifest.json`;
  const stremioUrl = manifestUrl.replace(/^https?:\/\//, "stremio://");
  return { pageUrl, manifestUrl, stremioUrl };
}
