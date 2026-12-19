// Trackers in the Worker (docs/tasks/P3-06e-trackers-consent.md, ADR-0024): a store without
// trackers keeps its strict policy and shows no banner; with trackers, the page carries the
// banner (hidden until its island decides), the trackers' data and the footer's link, and the
// policy adds only those trackers' hosts. No banner in the merchant's preview or on the
// password page.
import { describe, expect, it } from 'vitest';
import { handleStorefrontRequest } from '../src/handler.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';
import {
  buildFakeStore,
  createFakePlatformApi,
  PREVIEW_TOKEN,
  TOKEN,
} from './fake-platform-api.ts';

const PLAIN_STORE = 'f0000000-0000-4000-8000-000000000002';
const LOCKED_STORE = 'f0000000-0000-4000-8000-000000000003';
const trackers = [
  { provider: 'ga4', id: 'G-8XK2PQ4LMN', category: 'analytics' },
  { provider: 'meta', id: '441023567890123', category: 'marketing' },
] as const;
const withTrackers = (storeId: string, name: string) => {
  const store = buildFakeStore(storeId, name);
  return { ...store, preferences: { ...store.preferences, trackers } };
};
const api = createFakePlatformApi({
  [STORE_ID]: { store: withTrackers(STORE_ID, 'Urban Threads'), products: [], collections: [] },
  [PLAIN_STORE]: { store: buildFakeStore(PLAIN_STORE, 'Plain'), products: [], collections: [] },
  [LOCKED_STORE]: {
    store: withTrackers(LOCKED_STORE, 'Locked'),
    products: [],
    collections: [],
    password: 'open-sesame',
  },
});
const env = {
  STORE_HOSTS: createFakeHostTable({
    'tracked.example': { storeId: STORE_ID, primaryHost: 'tracked.example', defaultLocale: 'ar' },
    'plain.example': { storeId: PLAIN_STORE, primaryHost: 'plain.example', defaultLocale: 'ar' },
    'locked.example': { storeId: LOCKED_STORE, primaryHost: 'locked.example', defaultLocale: 'ar' },
  }),
  API_ORIGIN: 'https://api.test',
  STOREFRONT_API_TOKEN: TOKEN,
};

/**
 * Sends a request to the Worker.
 *
 * @param url - The address.
 * @returns The response, its body and its page policy.
 */
async function send(url: string) {
  const response = await handleStorefrontRequest(new Request(url), env, api.fetch);
  return {
    html: await response.text(),
    policy: response.headers.get('content-security-policy') ?? '',
  };
}

describe('a store without trackers', () => {
  it('keeps the strict policy and shows no banner', async () => {
    const { html, policy } = await send('https://plain.example/');
    expect(policy).toContain("script-src 'self';");
    expect(policy).toContain("connect-src 'self';");
    expect(html).not.toContain('<consent-banner');
    expect(html).not.toContain('data-consent-open');
  });
});

describe('a store with trackers', () => {
  it('carries the hidden banner, its trackers and the footer link, and allows their hosts', async () => {
    const { html, policy } = await send('https://tracked.example/');
    expect(html).toContain(
      '<consent-banner hidden data-trackers="[{&#34;provider&#34;:&#34;ga4&#34;',
    );
    expect(html).toContain('value="analytics"');
    expect(html).toContain('value="marketing"');
    expect(html).toContain('data-consent="reject"');
    expect(html).toMatch(/<script type="module" src="\/islands\/consent-banner\.\w+\.js">/u);
    expect(html).toContain('data-consent-open');
    // No tracker's script is in the page itself: the island loads it after consent.
    expect(html).not.toContain('googletagmanager');
    expect(policy).toContain(
      "script-src 'self' https://*.googletagmanager.com https://connect.facebook.net;",
    );
    expect(policy).toContain("connect-src 'self' https://*.google-analytics.com");
    expect(policy).not.toContain('tiktok');
    expect(policy).not.toContain('unsafe-inline');
  });

  it('shows no banner in the merchant’s preview or on the password page', async () => {
    const preview = await send(`https://tracked.example/?preview_theme=${PREVIEW_TOKEN}`);
    expect(preview.html).not.toContain('<consent-banner');
    expect(preview.policy).toContain("script-src 'self';");
    const locked = await send('https://locked.example/');
    expect(locked.html).toContain('password-form');
    expect(locked.html).not.toContain('<consent-banner');
    expect(locked.policy).toContain("script-src 'self';");
  });
});
