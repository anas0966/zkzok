/**
 * HTTP headers the admin is served with (P1-10): `vite preview` sends them, and the
 * production host must send the same. The build has no inline script or style, and talks
 * to the API through `/api` on its own origin, so everything is limited to `'self'`.
 * Not used by the development server, whose hot reload needs inline scripts.
 * @module admin
 */

/** Content-Security-Policy directives, one per entry. */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  // Radix's dialog scroll lock (react-remove-scroll) adds a <style> element; a static host
  // cannot give it a per-request nonce. Scripts stay strictly 'self'.
  "style-src 'self' 'unsafe-inline'",
  // The two-factor QR code is SVG; avatars may be data or blob URLs.
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
] as const;

/**
 * Builds the Content-Security-Policy header value.
 *
 * @returns The directives joined as the header expects (sent as `ADMIN_SECURITY_HEADERS`).
 */
export function buildContentSecurityPolicy(): string {
  return CONTENT_SECURITY_POLICY.join('; ');
}

/** Every security header of the admin document and its assets. */
export const ADMIN_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': buildContentSecurityPolicy(),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // Passkeys need WebAuthn on this origin only; nothing else is used.
  'Permissions-Policy':
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
  'Cross-Origin-Opener-Policy': 'same-origin',
  // Everything the admin loads is its own (fonts are self-hosted), so nothing else may embed.
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
