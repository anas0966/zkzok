import { describe, expect, it, vi } from 'vitest';
import ar from '../src/messages/ar.json' with { type: 'json' };
import en from '../src/messages/en.json' with { type: 'json' };
import { compareCatalogs, compileMessageCatalog } from '../src/catalog.ts';
import {
  formatCurrency,
  formatDate,
  formatFileSize,
  formatLanguageName,
  formatList,
  formatNumber,
  formatRegionName,
} from '../src/format.ts';
import {
  DEFAULT_LOCALE,
  getTextDirection,
  isSupportedLocale,
  parseAcceptLanguage,
  resolveLocale,
  toIntlLocale,
} from '../src/locales.ts';
import { createTranslator, wrapBidiIsolate } from '../src/translator.ts';

const FSI = '⁨';
const PDI = '⁩';
// Removes the invisible marks Intl adds (LRM, RLM, ALM, no-break space) to compare visible text.
const visible = (text: string): string =>
  text.replace(/[\u200e\u200f\u061c]/g, '').replace(/\u00a0/g, ' ');
// Removes the invisible isolation marks to compare visible text.
const stripIsolates = (text: string): string => text.replaceAll(FSI, '').replaceAll(PDI, '');

describe('locales', () => {
  it('knows the supported languages, their direction, and defaults to Arabic', () => {
    expect(DEFAULT_LOCALE).toBe('ar');
    expect(isSupportedLocale('en')).toBe(true);
    expect(isSupportedLocale('fr')).toBe(false);
    expect(getTextDirection('ar')).toBe('rtl');
    expect(getTextDirection('en')).toBe('ltr');
  });

  it('forces Western digits and the Gregorian calendar, keeping the region', () => {
    expect(toIntlLocale('ar')).toBe('ar-u-ca-gregory-nu-latn');
    expect(toIntlLocale('ar', 'SA')).toBe('ar-SA-u-ca-gregory-nu-latn');
    expect(toIntlLocale('en', 'IQ')).toBe('en-IQ-u-ca-gregory-nu-latn');
  });

  it('parses Accept-Language by weight and resolves to a supported language', () => {
    expect(parseAcceptLanguage('fr-FR;q=0.5, en-US, ar;q=0.9')).toEqual(['en-US', 'ar', 'fr-FR']);
    expect(parseAcceptLanguage('')).toEqual([]);
    expect(resolveLocale(['fr', 'en-GB'])).toBe('en');
    expect(resolveLocale(['ar-SY'])).toBe('ar');
    expect(resolveLocale(['de', 'fr'])).toBe('ar');
    expect(resolveLocale([])).toBe('ar');
  });
});

describe('createTranslator', () => {
  it('formats the six Arabic plural forms', () => {
    const t = createTranslator('ar', ar);
    const items = [0, 1, 2, 3, 11, 100].map((count) => t('order.items', { count }));
    expect(items).toEqual(['لا منتجات', 'منتج واحد', 'منتجان', '3 منتجات', '11 منتجًا', '100 منتج']);
  });

  it('shares Intl formatters between messages and translators (P3-01)', () => {
    const catalog = { a: '{n, number} {n, plural, one {x} other {y}}', b: '{n, number} b' };
    const plural = vi.spyOn(Intl, 'PluralRules');
    const numberFormat = vi.spyOn(Intl, 'NumberFormat');
    try {
      for (let round = 0; round < 5; round += 1) {
        const t = createTranslator('en', catalog, { region: 'KW' });
        expect(t('a', { n: 2 })).toBe('2 y');
        expect(t('b', { n: 3 })).toBe('3 b');
      }
      expect(plural.mock.calls.length).toBeLessThanOrEqual(1);
      expect(numberFormat.mock.calls.length).toBeLessThanOrEqual(2);
    } finally {
      plural.mockRestore();
      numberFormat.mockRestore();
    }
  });

  it('formats English plurals, selects and Western digits in Arabic', () => {
    const t = createTranslator('en', en);
    expect(t('order.items', { count: 0 })).toBe('No items');
    expect(t('order.items', { count: 1 })).toBe('1 item');
    expect(t('order.items', { count: 1200 })).toBe('1,200 items');
    expect(t('payment.method', { method: 'cash_on_delivery' })).toBe('Cash on delivery');
    expect(createTranslator('ar', ar)('order.items', { count: 1200 })).toBe('1,200 منتج');
  });

  it('isolates printed text arguments but not those that choose a branch', () => {
    const t = createTranslator('ar', ar);
    expect(t('payment.method', { method: 'bank_transfer' })).toBe('تحويل بنكي');
    expect(t('order.status', { status: 'paid' })).toBe('مدفوع');
  });

  it('isolates text arguments so mixed-direction values keep their order', () => {
    const t = createTranslator('ar', ar);
    expect(t('order.number', { number: '#1042' })).toBe(`الطلب ${FSI}#1042${PDI}`);
    expect(stripIsolates(t('order.number', { number: '#1042' }))).toBe('الطلب #1042');
  });

  it('returns plain text without isolation when asked, and leaves numbers alone', () => {
    const t = createTranslator('en', en, { isolateArguments: false });
    expect(t('order.number', { number: '#7' })).toBe('Order #7');
    expect(createTranslator('en', en)('validation.minLength', { min: 8 })).toBe(
      'Use at least 8 characters.',
    );
  });

  it('returns the key and reports a missing message instead of throwing', () => {
    const onError = vi.fn();
    const partial: Record<string, string> = { 'common.save': 'Save' };
    const t = createTranslator('en', partial, { onError });
    expect(t('common.close')).toBe('common.close');
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ key: 'common.close' }));
  });

  it('reports a message whose ICU syntax is broken and falls back to the key', () => {
    const onError = vi.fn();
    const t = createTranslator('en', { broken: 'Hello {name' }, { onError });
    expect(t('broken', { name: 'A' })).toBe('broken');
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe('wrapBidiIsolate', () => {
  it('wraps text in first-strong isolate marks', () => {
    expect(wrapBidiIsolate('Urban Threads')).toBe(`${FSI}Urban Threads${PDI}`);
  });
});

describe('formatters', () => {
  const day = new Date(Date.UTC(2026, 11, 7, 12));

  it('gives a file size in megabytes from a million bytes, else in whole kilobytes', () => {
    expect(formatFileSize('en', 1_234_567)).toBe('1.2 MB');
    expect(formatFileSize('ar', 380_000)).toBe('380 KB');
    expect(formatFileSize('en', 12)).toBe('1 KB');
  });

  it('uses Western digits for Arabic numbers, including Saudi and Iraqi regions', () => {
    expect(formatNumber('ar', 1234567.5)).toBe('1,234,567.5');
    expect(visible(formatNumber('ar', 0.25, { style: 'percent' }))).toBe('25%');
    expect(formatDate('ar', day, { dateStyle: 'long', timeZone: 'UTC' }, 'SA')).toBe(
      '7 ديسمبر 2026',
    );
    expect(formatDate('ar', day, { dateStyle: 'short', timeZone: 'UTC' }, 'IQ')).not.toMatch(
      /[٠-٩]/,
    );
  });

  it('uses each currency’s own decimals from CLDR', () => {
    expect(visible(formatCurrency('en', 25000, 'SYP'))).toBe('SYP 25,000');
    expect(visible(formatCurrency('en', 1500.5, 'IQD'))).toBe('IQD 1,501');
    expect(visible(formatCurrency('en', 49, 'SAR'))).toBe('SAR 49.00');
    expect(visible(formatCurrency('en', 3.25, 'JOD'))).toBe('JOD 3.250');
    expect(formatCurrency('ar', 49, 'SAR')).toContain('49.00');
  });

  it('joins lists in the language', () => {
    expect(formatList('en', ['Damascus', 'Riyadh', 'Baghdad'])).toBe(
      'Damascus, Riyadh, and Baghdad',
    );
    expect(formatList('ar', ['دمشق', 'الرياض'])).toBe('دمشق والرياض');
  });

  it('builds each Intl formatter once per locale and options (P3-01)', () => {
    const numberFormat = vi.spyOn(Intl, 'NumberFormat');
    const dateFormat = vi.spyOn(Intl, 'DateTimeFormat');
    try {
      for (let row = 0; row < 40; row += 1) {
        formatCurrency('en', row, 'KWD');
        formatNumber('en', row, { maximumFractionDigits: 3 });
        formatDate('en', day, { dateStyle: 'medium', timeZone: 'Asia/Kuwait' });
      }
      expect(numberFormat).toHaveBeenCalledTimes(2);
      expect(dateFormat).toHaveBeenCalledTimes(1);
      // Different options are a different formatter, with their own output.
      expect(formatNumber('en', 0.5, { style: 'percent' })).toBe('50%');
      expect(numberFormat).toHaveBeenCalledTimes(3);
    } finally {
      numberFormat.mockRestore();
      dateFormat.mockRestore();
    }
  });

  it('names countries and languages in the language shown', () => {
    expect(formatRegionName('en', 'SA')).toBe('Saudi Arabia');
    expect(formatRegionName('ar', 'JO')).toBe('الأردن');
    expect(formatLanguageName('en', 'ar')).toBe('Arabic');
    expect(formatLanguageName('ar', 'en')).toBe('الإنجليزية');
  });
});

describe('compareCatalogs', () => {
  it('finds missing and extra keys, different arguments, and broken ICU', () => {
    const base = { a: 'Hi {name}', b: 'B', c: '{n, plural, one {#} other {#}}' };
    const other = { a: 'Salut {nom}', c: '{n, plural, one {#} other {#', d: 'D' };
    expect(compareCatalogs(base, other)).toEqual([
      { key: 'a', problem: 'arguments', detail: 'expected {name}, found {nom}' },
      { key: 'b', problem: 'missing' },
      { key: 'c', problem: 'syntax', detail: expect.any(String) as string },
      { key: 'd', problem: 'extra' },
    ]);
  });

  it('accepts the shipped Arabic catalog against the English one', () => {
    expect(compareCatalogs(en, ar)).toEqual([]);
  });
});

describe('compileMessageCatalog (P1-11)', () => {
  const catalog = {
    plain: 'Save changes',
    greeting: 'Hello {name}',
    items:
      '{count, plural, zero {no items} one {one item} two {two items} few {# items} many {# items} other {# items}}',
    status: '{status, select, active {Active} archived {Archived} other {Unknown}}',
    price: 'Total: {amount, number}',
    bold: 'Read <b>this</b> first',
  };
  const values = { name: 'Rania', count: 3, status: 'archived', amount: 1234.5 };

  it('formats the parsed trees exactly like the strings, in both languages', () => {
    const compiled = compileMessageCatalog(catalog) as unknown as typeof catalog;
    for (const locale of ['ar', 'en'] as const) {
      const fromStrings = createTranslator(locale, catalog);
      const fromTrees = createTranslator(locale, compiled);
      for (const key of Object.keys(catalog) as (keyof typeof catalog)[]) {
        const tagValues = { ...values, b: (chunks: unknown) => `*${String(chunks)}*` };
        expect(fromTrees(key, key === 'bold' ? tagValues : values)).toBe(
          fromStrings(key, key === 'bold' ? tagValues : values),
        );
      }
    }
  });

  it('compiles the shared catalogs, and stops at a broken message', () => {
    expect(Object.keys(compileMessageCatalog(en))).toEqual(Object.keys(en));
    expect(Object.keys(compileMessageCatalog(ar))).toEqual(Object.keys(ar));
    expect(() => compileMessageCatalog({ broken: 'Hello {name' })).toThrow();
  });
});
