// The admin's policy for the theme editor's frame (docs/decisions/0022-theme-preview-tokens.md):
// storefronts on the platform's address only, and nothing framed without them.
import { describe, expect, it } from 'vitest';
import {
  buildAdminSecurityHeaders,
  buildContentSecurityPolicy,
  readStorefrontFrameSources,
} from '../src/security-headers.ts';

const media = { images: [], uploads: [] };

describe('the theme editor’s frame', () => {
  it('allows the storefronts of the address template, any subdomain', () => {
    expect(readStorefrontFrameSources({})).toEqual(['https://*.zkzok.com']);
    expect(
      readStorefrontFrameSources({ STOREFRONT_URL_TEMPLATE: 'http://{subdomain}.localhost:4330/' }),
    ).toEqual(['http://*.localhost:4330']);
    expect(readStorefrontFrameSources({ STOREFRONT_DOMAIN: 'shops.example' })).toEqual([
      'https://*.shops.example',
    ]);
    // A template that would open more than store subdomains is not used.
    expect(readStorefrontFrameSources({ STOREFRONT_URL_TEMPLATE: 'https://{subdomain}' })).toEqual(
      [],
    );
    expect(buildContentSecurityPolicy(media, ['https://*.zkzok.com'])).toContain(
      "frame-src 'self' https://*.zkzok.com",
    );
    expect(buildContentSecurityPolicy(media)).not.toContain('frame-src');
  });

  it('frames a store’s preview in every browser: not cross-origin isolated (P3-12)', () => {
    const headers = buildAdminSecurityHeaders(media, ['https://*.zkzok.com']);
    // Firefox blocks another site's frame in an isolated page, whatever its own policy.
    expect(headers).not.toHaveProperty('Cross-Origin-Embedder-Policy');
    // The window and the files stay the admin's own.
    expect(headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
    expect(headers['Cross-Origin-Resource-Policy']).toBe('same-origin');
  });
});
