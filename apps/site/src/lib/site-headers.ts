/**
 * The site's response headers (P5-13): Cloudflare serves them from `dist/_headers`, written
 * after each build (`scripts/write-headers.ts`). The policy allows the site's own files, the
 * API for the plan prices and the sales forms, and the admin for the sign-up form; nothing else.
 * @module site
 */
import type { SiteConfig } from './site-config.ts';

/** A year, for files whose name changes with their content. */
const IMMUTABLE_MAX_AGE_SECONDS = 31_536_000;

/**
 * Builds the content security policy.
 *
 * @param config - The build's settings.
 * @returns The policy.
 */
export function buildSiteContentSecurityPolicy(
  config: Pick<SiteConfig, 'apiUrl' | 'appUrl'>,
): string {
  const readOrigin = (url: string) => new URL(url).origin;
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    `connect-src ${readOrigin(config.apiUrl)}`,
    `form-action 'self' ${readOrigin(config.appUrl)} ${readOrigin(config.apiUrl)}`,
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * Builds the `_headers` file: security headers on every page, and a year's cache for the
 * built assets.
 *
 * @param config - The build's settings.
 * @returns The file's text.
 * @see buildSiteContentSecurityPolicy - the policy in it.
 */
export function buildSiteHeadersFile(config: Pick<SiteConfig, 'apiUrl' | 'appUrl'>): string {
  return [
    '/*',
    `  Content-Security-Policy: ${buildSiteContentSecurityPolicy(config)}`,
    '  Strict-Transport-Security: max-age=63072000; includeSubDomains',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
    '/_astro/*',
    `  Cache-Control: public, max-age=${String(IMMUTABLE_MAX_AGE_SECONDS)}, immutable`,
    '',
  ].join('\n');
}
