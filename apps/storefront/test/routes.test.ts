import { describe, expect, it } from 'vitest';
import { buildLocalePrefix, readPathLocale, readStorefrontRoute } from '../src/routes.ts';

const store = { locales: ['ar', 'en'] as const, defaultLocale: 'ar' as const };

describe('readStorefrontRoute', () => {
  it('reads the page and its handle, in the default language without a prefix', () => {
    expect(readStorefrontRoute('/', store)).toEqual({ locale: 'ar', page: 'index', path: '/' });
    expect(readStorefrontRoute('/collections/linen', store)).toEqual({
      locale: 'ar',
      page: 'collection',
      handle: 'linen',
      path: '/collections/linen',
    });
    expect(readStorefrontRoute('/products/%D9%82%D9%85%D9%8A%D8%B5/', store)).toMatchObject({
      page: 'product',
      handle: 'قميص',
    });
    expect(readStorefrontRoute('/search', store)).toMatchObject({ page: 'search' });
    // A content page (P3-06b).
    expect(readStorefrontRoute('/en/pages/size-guide', store)).toEqual({
      locale: 'en',
      page: 'page',
      handle: 'size-guide',
      path: '/pages/size-guide',
    });
  });

  it('reads another language from its prefix', () => {
    expect(readStorefrontRoute('/en', store)).toEqual({ locale: 'en', page: 'index', path: '/' });
    expect(readStorefrontRoute('/en/products/shirt', store)).toMatchObject({
      locale: 'en',
      page: 'product',
      handle: 'shirt',
      path: '/products/shirt',
    });
  });

  it('is not found for unknown paths, prefixes the store lacks, and bad handles', () => {
    for (const path of [
      '/fr/products/x',
      '/ar/products/x',
      '/products',
      '/products/a/b',
      '/pages',
      '/pages/a/b',
      '/collections/%E0%A4%A',
      `/products/${'x'.repeat(300)}`,
      '/admin',
    ]) {
      expect(readStorefrontRoute(path, store).page, path).toBe('404');
    }
    expect(readStorefrontRoute('/en/nothing', store).locale).toBe('en');
  });
});

describe('the cart’s paths (P4-04)', () => {
  it('reads the cart’s page and the paths its forms post to, in each language', () => {
    expect(readStorefrontRoute('/cart', store)).toEqual({
      locale: 'ar',
      page: 'cart',
      path: '/cart',
    });
    expect(readStorefrontRoute('/en/cart/add', store)).toEqual({
      locale: 'en',
      page: 'cart',
      path: '/cart/add',
      cartAction: 'add',
    });
    expect(readStorefrontRoute('/cart/change', store).cartAction).toBe('change');
    expect(readStorefrontRoute('/cart/note', store).cartAction).toBe('note');
    for (const path of ['/cart/clear', '/cart/add/more']) {
      expect(readStorefrontRoute(path, store).page).toBe('404');
    }
  });
});

describe('buildLocalePrefix', () => {
  it('has no prefix for the default language', () => {
    expect(buildLocalePrefix('ar', store)).toBe('');
    expect(buildLocalePrefix('en', store)).toBe('/en');
  });
});

describe('readPathLocale', () => {
  it('reads a known language prefix only', () => {
    expect(readPathLocale('/en/products/x')).toBe('en');
    expect(readPathLocale('/ar')).toBe('ar');
    expect(readPathLocale('/')).toBeUndefined();
    expect(readPathLocale('/products/en')).toBeUndefined();
    expect(readPathLocale('/fr/')).toBeUndefined();
  });
});
