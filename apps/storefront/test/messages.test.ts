import { compareCatalogs } from '@zkzok/i18n';
import { describe, expect, it } from 'vitest';
import { readStorefrontCatalog } from '../src/platform-pages.ts';

describe('storefront messages', () => {
  it('has the same keys and arguments in Arabic and English', () => {
    expect(compareCatalogs(readStorefrontCatalog('en'), readStorefrontCatalog('ar'))).toEqual([]);
  });
});
