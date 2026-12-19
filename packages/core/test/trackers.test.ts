// The store's trackers (docs/tasks/P3-06e-trackers-consent.md, ADR-0024): each tracker's id
// shape, its consent category and the hosts the page policy adds; saved once per tracker with
// a checked id, and only the turned-on ones given to the storefront.
import { describe, expect, it } from 'vitest';
import {
  buildTrackerScriptUrl,
  connectOnlineStoreToCatalog,
  createStoreAccessKey,
  isTrackerIdValid,
  listTrackerSources,
  readOnlineStore,
  saveStorePreferences,
  StoreSettingsError,
} from '../src/modules/online-store/index.ts';
import { createThemePreviewKey } from '../src/modules/online-store/preview.ts';
import { imgproxy } from './media-harness.ts';
import { client, createCatalogStore } from './store-harness.ts';

const secret = 'test-only-secret-with-at-least-32-characters';
const shop = {
  database: client,
  urls: imgproxy,
  previewKey: createThemePreviewKey(secret),
  accessKey: createStoreAccessKey(secret),
};

connectOnlineStoreToCatalog();

describe('tracker rules', () => {
  it('checks each tracker’s id shape before any address is built', () => {
    expect(isTrackerIdValid('ga4', 'G-8XK2PQ4LMN')).toBe(true);
    expect(isTrackerIdValid('ga4', 'UA-1234-1')).toBe(false);
    expect(isTrackerIdValid('meta', '441023567890123')).toBe(true);
    expect(isTrackerIdValid('meta', '4410"><script>')).toBe(false);
    expect(isTrackerIdValid('tiktok', 'C4ABCDEFGH1234567890')).toBe(true);
    expect(isTrackerIdValid('snapchat', '3c1f2a8e-5b7d-4e2f-9a10-6c8d4b2e7f31')).toBe(true);
    expect(isTrackerIdValid('snapchat', 'not-a-uuid')).toBe(false);
    expect(buildTrackerScriptUrl('ga4', 'G-8XK2PQ4LMN')).toBe(
      'https://www.googletagmanager.com/gtag/js?id=G-8XK2PQ4LMN',
    );
    expect(buildTrackerScriptUrl('tiktok', 'bad id')).toBeNull();
  });

  it('lists each host once, for the turned-on trackers only', () => {
    expect(listTrackerSources([])).toEqual({ script: [], connect: [], img: [] });
    const sources = listTrackerSources(['meta', 'tiktok']);
    expect(sources.script).toEqual([
      'https://connect.facebook.net',
      'https://analytics.tiktok.com',
    ]);
    expect(sources.connect).toEqual([
      'https://www.facebook.com',
      'https://connect.facebook.net',
      'https://analytics.tiktok.com',
    ]);
  });
});

describe('a store’s trackers', () => {
  it('saves them, refusing a wrong id or a tracker twice, and gives shoppers the running ones', async () => {
    const { owner, storeId } = await createCatalogStore();
    const saved = await saveStorePreferences(client, owner, storeId, {
      trackers: [
        { provider: 'ga4', trackerId: ' G-8XK2PQ4LMN ', enabled: true },
        { provider: 'meta', trackerId: '441023567890123', enabled: false },
      ],
    });
    expect(saved.trackers).toEqual([
      { provider: 'ga4', trackerId: 'G-8XK2PQ4LMN', enabled: true },
      { provider: 'meta', trackerId: '441023567890123', enabled: false },
    ]);
    const store = await readOnlineStore(shop, storeId, {});
    expect(store?.preferences.trackers).toEqual([
      { provider: 'ga4', id: 'G-8XK2PQ4LMN', category: 'analytics' },
    ]);

    const refuse = async (trackers: Parameters<typeof saveStorePreferences>[3]['trackers']) => {
      try {
        await saveStorePreferences(client, owner, storeId, { trackers });
      } catch (error) {
        if (error instanceof StoreSettingsError) return [error.code, error.field];
        throw error;
      }
      throw new Error('expected a refusal');
    };
    expect(await refuse([{ provider: 'tiktok', trackerId: 'short', enabled: true }])).toEqual([
      'VALIDATION',
      'trackers.0.trackerId',
    ]);
    expect(
      await refuse([
        { provider: 'ga4', trackerId: 'G-AAAA1111', enabled: true },
        { provider: 'ga4', trackerId: 'G-BBBB2222', enabled: true },
      ]),
    ).toEqual(['VALIDATION', 'trackers.1.provider']);
    // Another save leaves the trackers as they were.
    const other = await saveStorePreferences(client, owner, storeId, { autoRedirect: false });
    expect(other.trackers).toHaveLength(2);
  });
});
