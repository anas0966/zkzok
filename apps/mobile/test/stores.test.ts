import { describe, expect, it } from '@jest/globals';
import { Platform } from 'react-native';
import { buildAdminUrl, readApiUrl } from '../src/api/addresses.ts';
import { readDeviceValue } from '../src/device/device-storage.ts';
import {
  clearChosenStore,
  readChosenStoreId,
  saveChosenStoreId,
} from '../src/stores/chosen-store.ts';
import {
  describeStoreStanding,
  listOpenStores,
  formatStoreAddress,
  type SwitcherStore,
} from '../src/stores/my-stores.ts';

const NOW = new Date('2027-01-02T12:00:00Z');

/**
 * Builds a store for the switcher.
 *
 * @param fields - What differs from an open, selling store.
 * @returns The store.
 */
function storeWith(fields: Partial<SwitcherStore>): SwitcherStore {
  return {
    id: 's1',
    name: 'Urban Threads',
    storefrontUrl: 'https://urbanthreads.com/',
    country: 'JO',
    archivedAt: null,
    trialEndsAt: null,
    lockReason: null,
    defaultCurrency: 'JOD',
    permissions: [],
    ...fields,
  };
}

/**
 * Runs a check as the web build would.
 *
 * @param check - The check.
 */
function onTheWeb(check: () => void): void {
  const os = Platform.OS;
  Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
  try {
    check();
  } finally {
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
  }
}

describe("the switcher's stores", () => {
  it('leaves archived stores out and writes the address without its scheme', () => {
    const open = storeWith({ id: 'open' });
    const archived = storeWith({ id: 'old', archivedAt: '2026-12-01T00:00:00Z' });
    expect(listOpenStores([open, archived])).toEqual([open]);
    expect(formatStoreAddress(open)).toBe('urbanthreads.com');
  });

  it('tells a locked store, a trial with its days left, and a selling one apart', () => {
    expect(describeStoreStanding(storeWith({ lockReason: 'unpaid' }), NOW)).toEqual({
      kind: 'locked',
    });
    expect(describeStoreStanding(storeWith({ trialEndsAt: '2027-01-08T06:00:00Z' }), NOW)).toEqual({
      kind: 'trial',
      daysLeft: 6,
    });
    expect(describeStoreStanding(storeWith({ trialEndsAt: '2026-12-30T00:00:00Z' }), NOW)).toEqual({
      kind: 'live',
    });
    expect(describeStoreStanding(storeWith({}), NOW)).toEqual({ kind: 'live' });
  });
});

describe('the chosen store', () => {
  it("is kept in the phone's encrypted store and forgotten on demand", async () => {
    expect(await readChosenStoreId()).toBeNull();
    await saveChosenStoreId('s1');
    expect(await readChosenStoreId()).toBe('s1');
    expect(await readDeviceValue('zkzok.storeId')).toBe('s1');
    await clearChosenStore();
    expect(await readChosenStoreId()).toBeNull();
  });

  it("is kept in the browser's storage on the web build", async () => {
    const kept = new Map<string, string>();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        location: { origin: 'http://127.0.0.1:4360' },
        localStorage: {
          getItem: (key: string) => kept.get(key) ?? null,
          setItem: (key: string, value: string) => kept.set(key, value),
          removeItem: (key: string) => kept.delete(key),
        },
      },
    });
    const os = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    try {
      await saveChosenStoreId('s2');
      expect(kept.get('zkzok.storeId')).toBe('s2');
      expect(await readChosenStoreId()).toBe('s2');
      await clearChosenStore();
      expect(kept.size).toBe(0);
    } finally {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    }
  });
});

describe('addresses', () => {
  it('reaches the API at the build-time address on a phone, through /api on the web', () => {
    process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test/';
    expect(readApiUrl()).toBe('https://api.example.test');
    delete process.env.EXPO_PUBLIC_API_URL;
    expect(readApiUrl()).toBe('http://127.0.0.1:3000');
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { location: { origin: 'http://127.0.0.1:4360' } },
    });
    onTheWeb(() => {
      expect(readApiUrl()).toBe('http://127.0.0.1:4360/api');
    });
    expect(buildAdminUrl('/sign-up')).toBe('http://127.0.0.1:4320/sign-up');
  });
});
