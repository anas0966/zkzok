// Pure rules of the catalog (docs/tasks/P2-02): money, handles, publishing, combinations and
// the rich-text allowlist.
import { describe, expect, it } from 'vitest';
import {
  createProductHandle,
  isProductPublished,
  normalizeSearchText,
  listVariantCombinations,
  sanitizeRichText,
} from '../src/modules/catalog/index.ts';
import {
  CURRENCY_MINOR_DIGITS,
  MAX_MINOR_AMOUNT,
  STORE_CURRENCIES,
  formatMinorUnits,
  parseMinorUnits,
} from '../src/modules/stores/index.ts';

describe('money in minor units (ADR-0016)', () => {
  it('knows the ISO 4217 digits of every store currency', () => {
    for (const currency of STORE_CURRENCIES) {
      expect([0, 2, 3]).toContain(CURRENCY_MINOR_DIGITS[currency]);
    }
    expect(CURRENCY_MINOR_DIGITS.JOD).toBe(3);
    expect(CURRENCY_MINOR_DIGITS.USD).toBe(2);
  });

  it('parses decimal text without floating point, refusing extra digits', () => {
    expect(parseMinorUnits('12', 'USD')).toBe(1200);
    expect(parseMinorUnits('12.5', 'USD')).toBe(1250);
    expect(parseMinorUnits('0.29', 'USD')).toBe(29);
    expect(parseMinorUnits(' 1.005 ', 'JOD')).toBe(1005);
    expect(parseMinorUnits('١٢٫٥', 'JOD')).toBe(12500);
    expect(parseMinorUnits('۷.۵', 'SAR')).toBe(750);
    expect(parseMinorUnits('.5', 'USD')).toBe(50);
    for (const bad of ['', '1.005', '-1', '1e3', '1,000', '12.', 'abc', '0x10', '1 2']) {
      expect(parseMinorUnits(bad, 'USD'), bad).toBeNull();
    }
    expect(parseMinorUnits(String(MAX_MINOR_AMOUNT / 100 + 1), 'USD')).toBeNull();
  });

  it('formats minor units back to plain decimal text', () => {
    expect(formatMinorUnits(1250, 'USD')).toBe('12.50');
    expect(formatMinorUnits(5, 'USD')).toBe('0.05');
    expect(formatMinorUnits(1005, 'KWD')).toBe('1.005');
    expect(formatMinorUnits(0, 'JOD')).toBe('0.000');
    expect(parseMinorUnits(formatMinorUnits(987_654_321, 'BHD'), 'BHD')).toBe(987_654_321);
  });
});

describe('product handles', () => {
  it('folds Arabic spelling variants for search (P2-12)', () => {
    expect(normalizeSearchText('أحمرُ')).toBe('احمر');
    expect(normalizeSearchText('إبريق آلة ٱلقهوة')).toBe('ابريق اله القهوه');
    expect(normalizeSearchText('مصطفى')).toBe('مصطفي');
    expect(normalizeSearchText('قـــميص كتّان')).toBe('قميص كتان');
    expect(normalizeSearchText('Linen 100%')).toBe('Linen 100%');
  });

  it('keeps Arabic and Latin letters and digits, joined by hyphens', () => {
    expect(createProductHandle('Linen Shirt — Blue / XL')).toBe('linen-shirt-blue-xl');
    expect(createProductHandle('قميص كتّان أزرق')).toBe('قميص-كتان-أزرق');
    expect(createProductHandle('  Café 2025!! ')).toBe('café-2025');
    expect(createProductHandle('💥💥')).toBe('product');
  });

  it('stays within the length limit without splitting a character', () => {
    const handle = createProductHandle('ق'.repeat(400));
    expect(
      Array.from(new Intl.Segmenter('ar', { granularity: 'grapheme' }).segment(handle)),
    ).toHaveLength(255);
  });
});

describe('publishing', () => {
  const now = new Date('2026-12-10T10:00:00Z');
  it('is published only when active and its time has come', () => {
    expect(isProductPublished({ status: 'active', publishAt: null }, now)).toBe(true);
    expect(
      isProductPublished({ status: 'active', publishAt: new Date('2026-12-10T09:00:00Z') }, now),
    ).toBe(true);
    expect(
      isProductPublished({ status: 'active', publishAt: new Date('2026-12-11T00:00:00Z') }, now),
    ).toBe(false);
    expect(isProductPublished({ status: 'draft', publishAt: null }, now)).toBe(false);
    expect(isProductPublished({ status: 'archived', publishAt: null }, now)).toBe(false);
  });
});

describe('variant combinations', () => {
  it('lists every combination of option values, in option order', () => {
    expect(listVariantCombinations([])).toEqual([[]]);
    expect(listVariantCombinations([{ values: ['Blue', 'Red'] }, { values: ['S', 'M'] }])).toEqual([
      ['Blue', 'S'],
      ['Blue', 'M'],
      ['Red', 'S'],
      ['Red', 'M'],
    ]);
  });
});

describe('rich text (descriptions)', () => {
  it('keeps the allowed formatting and safe links', () => {
    expect(
      sanitizeRichText(
        '<h2 dir="rtl">عنوان</h2><p>Soft <strong>linen</strong> <em>shirt</em></p><ul><li>One</li></ul>' +
          '<p><a href="https://example.com/size" target="_blank">Size guide</a></p>',
      ),
    ).toBe(
      '<h2 dir="rtl">عنوان</h2><p>Soft <strong>linen</strong> <em>shirt</em></p><ul><li>One</li></ul>' +
        '<p><a href="https://example.com/size" rel="noopener noreferrer nofollow">Size guide</a></p>',
    );
  });

  it.each([
    ['<script>alert(1)</script><p>ok</p>', '<p>ok</p>'],
    ['<img src="x" onerror="alert(1)">', ''],
    ['<p onclick="alert(1)" style="color:red">hi</p>', '<p>hi</p>'],
    ['<a href="javascript:alert(1)">x</a>', '<a rel="noopener noreferrer nofollow">x</a>'],
    [
      '<a href="data:text/html,<script>alert(1)</script>">x</a>',
      '<a rel="noopener noreferrer nofollow">x</a>',
    ],
    ['<a href="//evil.example">x</a>', '<a rel="noopener noreferrer nofollow">x</a>'],
    ['<iframe src="https://evil.example"></iframe><p>a</p>', '<p>a</p>'],
    ['<svg><script>alert(1)</script></svg>', ''],
    ['<style>p{}</style><p dir="evil">a</p>', '<p>a</p>'],
    ['<p>   </p>', ''],
  ])('removes what could run or restyle: %s', (input, expected) => {
    expect(sanitizeRichText(input)).toBe(expected);
  });
});
