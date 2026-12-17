// The default theme (docs/tasks/P3-04a-default-theme.md): its files hold together, its texts
// match in both languages, and its stylesheet keeps only the design tokens' variables.
import { compareCatalogs } from '@zkzok/i18n';
import tokens from '@zkzok/ui/tokens.css';
import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME, extractTokenVariables } from '../themes/default/index.ts';
import { readThemeStyleHash, renderThemePage, translateThemeText } from '../src/theme.ts';

describe('the default theme', () => {
  it('has a section file for every section its templates and groups place', () => {
    const templates = [
      ...Object.values(DEFAULT_THEME.templates),
      DEFAULT_THEME.groups.header,
      DEFAULT_THEME.groups.footer,
    ];
    for (const template of templates) {
      for (const id of template.order) {
        const type = template.sections[id]?.type ?? '';
        expect(DEFAULT_THEME.files[`sections/${type}.liquid`], `${id}: ${type}`).toBeDefined();
      }
    }
  });

  it('has the same texts and arguments in Arabic and English', () => {
    expect(compareCatalogs(DEFAULT_THEME.locales.en, DEFAULT_THEME.locales.ar)).toEqual([]);
    expect(translateThemeText(DEFAULT_THEME, 'ar', 'collection.count', { count: 3 })).toBe(
      '3 منتجات',
    );
  });

  it('keeps only the design tokens’ variables in its stylesheet', () => {
    const variables = extractTokenVariables(tokens);
    expect(variables).toMatch(/^:root \{/u);
    expect(variables).toContain(':lang(ar) {');
    expect(variables).toContain('--primary:');
    expect(variables).toContain('--radius-xl: 12px;');
    expect(variables).toContain('--shadow-lg:');
    expect(variables).not.toContain('--color-primary');
    for (const foreign of ['@theme', '@utility', 'data-theme']) {
      expect(variables).not.toContain(foreign);
      expect(DEFAULT_THEME.stylesheet).not.toContain(foreign);
    }
  });

  it('fingerprints its stylesheet for the page policy', async () => {
    const hash = await readThemeStyleHash(DEFAULT_THEME);
    expect(hash).toMatch(/^sha256-[A-Za-z0-9+/]{43}=$/u);
    expect(await readThemeStyleHash(DEFAULT_THEME)).toBe(hash);
  });

  it('formats money with the currency’s own digits and Western numerals', async () => {
    const html = await renderThemePage(DEFAULT_THEME, 'search', {
      request: { locale: 'ar', dir: 'rtl', year: 2026 },
      shop: { name: 'Shop' },
      routes: { root: '/', search: '/search', languages: [] },
      nav_collections: [],
      page_title: 'Shop',
      listing: {
        products: {
          items: [
            {
              handle: 'a',
              url: '/products/a',
              title: 'A',
              available: true,
              image: null,
              price: {
                min: { amountMinor: 25_500, currency: 'JOD' },
                max: { amountMinor: 25_500, currency: 'JOD' },
                compareAt: { amountMinor: 30_000, currency: 'JOD' },
              },
            },
          ],
          total: 1,
          page: 1,
          pageSize: 24,
          pageCount: 1,
        },
        sort: 'created_desc',
        sort_options: ['created_desc'],
        shown: 1,
        progress: 100,
        next_url: null,
        query: '',
      },
    });
    expect(html).toContain('25.500');
    expect(html).toContain('30.000');
    expect(html).not.toMatch(/[٠-٩]/u);
    // 15% off, rounded down.
    expect(html).toContain('-15%');
  });
});
