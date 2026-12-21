/**
 * HTTP headers the admin is served with (P1-10): `vite preview` sends them, and the
 * production host must send the same. The build has no inline script or style, and talks
 * to the API through `/api` on its own origin, so everything is limited to `'self'`, apart
 * from product media (P2-04): images from the image service, uploads to object storage.
 * Not used by the development server, whose hot reload needs inline scripts.
 * @module admin
 */

/** Where product media lives, as origins (`https://images.example.com`). */
export interface MediaOrigins {
  /** The image service (imgproxy now, Cloudflare Images at launch). */
  readonly images: readonly string[];
  /** Object storage, where the browser uploads with signed forms. */
  readonly uploads: readonly string[];
}

/**
 * Content-Security-Policy directives, one per entry.
 *
 * @param media - The media origins to allow.
 * @param frames - The storefront sources the theme editor may frame.
 * @returns The directives.
 */
const listPolicyDirectives = (
  media: MediaOrigins,
  frames: readonly string[],
): readonly string[] => [
  "default-src 'self'",
  "script-src 'self'",
  // Radix's dialog scroll lock (react-remove-scroll) adds a <style> element; a static host
  // cannot give it a per-request nonce. Scripts stay strictly 'self'.
  "style-src 'self' 'unsafe-inline'",
  // The two-factor QR code is SVG; avatars may be data or blob URLs.
  ["img-src 'self' data: blob:", ...media.images].join(' '),
  "font-src 'self'",
  ["connect-src 'self'", ...media.uploads].join(' '),
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  // The theme editor frames the store showing its draft (P3-06a, ADR-0022).
  ...(frames.length > 0 ? [["frame-src 'self'", ...frames].join(' ')] : []),
  "frame-ancestors 'none'",
];

/**
 * Builds the Content-Security-Policy header value.
 *
 * @param media - The media origins to allow.
 * @param frames - The storefront sources the theme editor may frame.
 * @returns The directives joined as the header expects.
 */
export function buildContentSecurityPolicy(
  media: MediaOrigins,
  frames: readonly string[] = [],
): string {
  return listPolicyDirectives(media, frames).join('; ');
}

/**
 * Reads the storefronts the theme editor frames, as a CSP source: the API's address template
 * (`STOREFRONT_URL_TEMPLATE`) with any subdomain, on the platform's domain
 * (`STOREFRONT_DOMAIN`). Previews always use that address, never a merchant's own domain.
 *
 * @param environment - Usually `process.env`.
 * @returns The sources, e.g. `https://*.zkzok.com`.
 */
export function readStorefrontFrameSources(
  environment: Readonly<Record<string, string | undefined>>,
): readonly string[] {
  const template = environment['STOREFRONT_URL_TEMPLATE'] ?? 'https://{subdomain}.{domain}';
  const source = template
    .replaceAll('{subdomain}', '*')
    .replaceAll('{domain}', environment['STOREFRONT_DOMAIN'] ?? 'zkzok.com')
    .replace(/\/+$/u, '');
  return /^https?:\/\/\*\.[a-z0-9.-]+(?::\d+)?$/u.test(source) ? [source] : [];
}

/**
 * Reads the media origins from the environment the build or preview runs in: the image
 * service (`MEDIA_IMGPROXY_URL`) and the storage browsers upload to (`MEDIA_S3_PUBLIC_ENDPOINT`).
 *
 * @param environment - Usually `process.env`.
 * @returns The origins (none when unset).
 */
export function readMediaOrigins(
  environment: Readonly<Record<string, string | undefined>>,
): MediaOrigins {
  const toOrigins = (value: string | undefined) => {
    try {
      return value ? [new URL(value).origin] : [];
    } catch {
      return [];
    }
  };
  return {
    images: toOrigins(environment['MEDIA_IMGPROXY_URL']),
    uploads: toOrigins(environment['MEDIA_S3_PUBLIC_ENDPOINT']),
  };
}

/**
 * Every security header of the admin document and its assets.
 *
 * @param media - The media origins to allow.
 * @param frames - The storefront sources the theme editor may frame.
 * @returns The headers.
 */
export function buildAdminSecurityHeaders(
  media: MediaOrigins,
  frames: readonly string[] = [],
): Readonly<Record<string, string>> {
  return {
    'Content-Security-Policy': buildContentSecurityPolicy(media, frames),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // Passkeys need WebAuthn on this origin only; nothing else is used.
    'Permissions-Policy':
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
    'Cross-Origin-Opener-Policy': 'same-origin',
    // No Cross-Origin-Embedder-Policy (P3-12, owner's decision): Firefox blocks another
    // site's frame inside a cross-origin isolated page, whatever that frame sends, and the
    // theme editor frames the store's preview. The admin uses nothing isolation unlocks.
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
}
