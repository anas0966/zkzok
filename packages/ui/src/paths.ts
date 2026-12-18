/**
 * Paths shared by the admin and the storefront: no React here.
 * @module ui
 */

/**
 * Keeps a destination only when it is a path on the same site: it starts with one `/`, not
 * `//` or `/\\`, which browsers read as another host (no open redirect).
 *
 * @param value - The destination asked for (a search parameter).
 * @returns The path, or `/`.
 */
export function readSafeRedirectPath(value: unknown): string {
  return typeof value === 'string' && /^\/(?![/\\])/u.test(value) ? value : '/';
}
