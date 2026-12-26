/**
 * Security headers of every storefront response (P3-02). Pages carry no inline script or
 * style; islands (P3-05) are files from the store's own origin, and images come from the
 * image service.
 * @module storefront
 */

import type { TrackerSources } from '@zkzok/core/online-store/trackers';

/** Two years, the usual HSTS lifetime. */
const HSTS_SECONDS = 63_072_000;

/**
 * Builds the security headers of a response.
 *
 * @param options - Whether the request came over HTTPS, the image service's origins, the
 *   fingerprints of inline stylesheets, who may frame the page, and what it may frame.
 * @returns The headers. HSTS only over HTTPS, and without `includeSubDomains`: a
 *   merchant's other subdomains are not the platform's to decide.
 */
export function buildStorefrontSecurityHeaders(options: {
  readonly secure: boolean;
  readonly imageOrigins: readonly string[];
  /** Fingerprints (`sha256-…`) of the page's inline stylesheets, the only inline CSS allowed. */
  readonly styleHashes?: readonly string[];
  /**
   * Origins that may frame the page: the admin, for a theme preview only (ADR-0022). Without
   * them no one may.
   */
  readonly frameAncestors?: readonly string[];
  /**
   * The hosts of the store's trackers (P3-06e, ADR-0024), from the platform's fixed table:
   * loaded only after consent. Without trackers the policy stays as strict as ever.
   */
  readonly trackerSources?: TrackerSources;
  /**
   * Origins the page may frame: a card order's payment app fields (P5-05, ADR-0030), on that
   * order's page only. Without them the page frames only its own origin.
   */
  readonly frameSources?: readonly string[];
}): Readonly<Record<string, string>> {
  const framers = options.frameAncestors ?? [];
  const trackers = options.trackerSources ?? { script: [], connect: [], img: [] };
  const policy = [
    "default-src 'self'",
    ["script-src 'self'", ...trackers.script].join(' '),
    ["style-src 'self'", ...(options.styleHashes ?? []).map((hash) => `'${hash}'`)].join(' '),
    ["img-src 'self' data:", ...options.imageOrigins, ...trackers.img].join(' '),
    "font-src 'self'",
    ["connect-src 'self'", ...trackers.connect].join(' '),
    ...(options.frameSources && options.frameSources.length > 0
      ? [["frame-src 'self'", ...options.frameSources].join(' ')]
      : []),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    framers.length > 0 ? `frame-ancestors ${framers.join(' ')}` : "frame-ancestors 'none'",
    ...(options.secure ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
  return {
    'Content-Security-Policy': policy,
    'X-Content-Type-Options': 'nosniff',
    // X-Frame-Options cannot name an origin; frame-ancestors decides when the admin may frame.
    ...(framers.length > 0 ? {} : { 'X-Frame-Options': 'DENY' }),
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    ...(options.secure ? { 'Strict-Transport-Security': `max-age=${String(HSTS_SECONDS)}` } : {}),
  };
}
