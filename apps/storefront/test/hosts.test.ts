import { describe, expect, it } from 'vitest';
import { normalizeRequestHost, readStoreHost } from '../src/hosts.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';

describe('normalizeRequestHost', () => {
  it('lower-cases and drops the trailing dot', () => {
    expect(normalizeRequestHost('Shop.Example.COM.')).toBe('shop.example.com');
    expect(normalizeRequestHost('xn--mgbh0fb.example')).toBe('xn--mgbh0fb.example');
  });

  it('has no store for addresses and malformed names', () => {
    for (const host of [
      '127.0.0.1',
      '[::1]',
      '',
      '.',
      '-shop.example',
      'shop_.example',
      'a..b',
      `${'a'.repeat(250)}.com`,
    ]) {
      expect(normalizeRequestHost(host), host).toBeNull();
    }
  });
});

describe('readStoreHost', () => {
  const good = { storeId: STORE_ID, primaryHost: 'shop.example', defaultLocale: 'ar' };

  it('reads a host’s row', async () => {
    const table = createFakeHostTable({ 'shop.example': good });
    expect(await readStoreHost(table, 'shop.example')).toEqual(good);
    expect(table.reads).toEqual(['host:shop.example']);
  });

  it('treats an absent or malformed row as no store', async () => {
    const table = createFakeHostTable({
      'a.example': 'not json',
      'b.example': { ...good, storeId: 'nope' },
      'c.example': { ...good, primaryHost: 'Evil.Example/x' },
      'd.example': { ...good, defaultLocale: 'fr' },
      'e.example': null,
    });
    for (const host of [
      'a.example',
      'b.example',
      'c.example',
      'd.example',
      'e.example',
      'x.example',
    ]) {
      expect(await readStoreHost(table, host), host).toBeNull();
    }
  });
});
