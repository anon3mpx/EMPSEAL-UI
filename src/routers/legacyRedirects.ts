/**
 * Removed V1 app paths and the V2 page that replaced each. Old bookmarks and
 * shared links land on the V2 page instead of a 404. `/limit` is deliberately
 * absent: EMPX runs no limit-orders product.
 */
export const LEGACY_REDIRECTS: Readonly<Record<string, string>> = Object.freeze({
  "/swap": "/swap-v2",
  "/cross": "/cross-v2",
  "/gas": "/gas-v2",
  "/portfolio": "/portfolio-v2",
  "/widget": "/widget-v2",
  "/multi": "/multi-v2",
  "/bridge": "/swap-v2",
});

/** V2 target for a legacy path (query string kept), or null when not legacy. */
export function legacyRedirectTarget(pathname: string, search: string): string | null {
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  const target = Object.prototype.hasOwnProperty.call(LEGACY_REDIRECTS, path) ? LEGACY_REDIRECTS[path] : null;
  return target ? `${target}${search}` : null;
}
