// The translation and prices-by-market tabs' forms (docs/tasks/P2-05-translations-market-prices.md):
// conversions both ways, what is dropped, progress, and refusals by field.
import { describe, expect, it } from 'vitest';
import {
  convertMarketPricesFormToInput,
  convertMarketPricesToForm,
} from '../src/product-editor/market-prices-form.ts';
import {
  calculateTranslationPercent,
  convertTranslationFormToInput,
  convertTranslationToForm,
  measureTranslationProgress,
} from '../src/product-editor/translation-form.ts';

// A product in Arabic (the default language): two sizes and one image.
const PRODUCT = {
  title: 'قميص كتان',
  descriptionHtml: '<p>ناعم</p>',
  seoTitle: null,
  seoDescription: '',
  options: [{ id: 'o1', name: 'المقاس', values: ['M', 'L'] }],
  media: [
    { id: 'm1', alt: 'من الأمام' },
    { id: 'm2', alt: '' },
  ],
  variants: [{ id: 'v1' }, { id: 'v2' }],
} as const;

describe('the translation form', () => {
  it('reads a saved translation and writes it back, dropping empty texts and removed items', () => {
    const form = convertTranslationToForm({
      locale: 'en',
      title: 'Linen shirt',
      descriptionHtml: null,
      seoTitle: null,
      seoDescription: null,
      options: [
        { optionId: 'o1', name: 'Size', values: [{ value: 'M', translation: 'Medium' }] },
        { optionId: 'gone', name: 'Colour', values: [] },
      ],
      mediaAlt: [{ mediaId: 'm1', alt: 'Front' }],
    });
    expect(form).toMatchObject({
      title: 'Linen shirt',
      descriptionHtml: '',
      optionNames: { o1: 'Size', gone: 'Colour' },
      optionValues: { o1: { M: 'Medium' } },
      mediaAlt: { m1: 'Front' },
    });
    const input = convertTranslationFormToInput(
      'en',
      { ...form, seoTitle: '  ', optionValues: { o1: { M: ' Medium ', L: '' } } },
      PRODUCT as never,
    );
    expect(input).toEqual({
      locale: 'en',
      title: 'Linen shirt',
      descriptionHtml: null,
      seoTitle: null,
      seoDescription: null,
      options: [{ optionId: 'o1', name: 'Size', values: [{ value: 'M', translation: 'Medium' }] }],
      mediaAlt: [{ mediaId: 'm1', alt: 'Front' }],
    });
    expect(convertTranslationToForm(undefined)).toMatchObject({ title: '', optionNames: {} });
  });

  it('counts only texts the default language has', () => {
    const empty = convertTranslationToForm(undefined);
    // Title, description, option name, two values, one image's text: six.
    expect(measureTranslationProgress(PRODUCT as never, empty)).toEqual({
      translated: 0,
      total: 6,
    });
    const some = { ...empty, title: 'Shirt', optionValues: { o1: { M: 'Medium' } }, seoTitle: 'x' };
    const progress = measureTranslationProgress(PRODUCT as never, some);
    expect(progress).toEqual({ translated: 2, total: 6 });
    expect(calculateTranslationPercent(progress)).toBe(33);
    expect(calculateTranslationPercent({ translated: 0, total: 0 })).toBe(100);
  });
});

describe('the prices-by-market form', () => {
  it('opens a market with saved prices as fixed, in its currency’s digits', () => {
    const form = convertMarketPricesToForm(
      {
        variants: PRODUCT.variants as never,
        marketPrices: [
          {
            variantId: 'v1',
            market: 'KW',
            currency: 'KWD',
            priceMinor: 12_500,
            compareAtPriceMinor: null,
          },
        ],
      },
      ['KW', 'SA'],
    );
    expect(form).toEqual({
      KW: {
        fixed: true,
        prices: { v1: { price: '12.500', compareAt: '' }, v2: { price: '', compareAt: '' } },
      },
      SA: {
        fixed: false,
        prices: { v1: { price: '', compareAt: '' }, v2: { price: '', compareAt: '' } },
      },
    });
  });

  it('sends fixed markets only, and names each refused amount', () => {
    const product = { variants: PRODUCT.variants as never };
    const valid = convertMarketPricesFormToInput(
      {
        SA: {
          fixed: true,
          prices: {
            v1: { price: '95', compareAt: '120.50' },
            v2: { price: '99.00', compareAt: '' },
          },
        },
        AE: { fixed: false, prices: { v1: { price: 'nonsense', compareAt: '' } } },
      },
      product,
    );
    expect(valid).toEqual({
      input: [
        { variantId: 'v1', market: 'SA', priceMinor: 9_500, compareAtPriceMinor: 12_050 },
        { variantId: 'v2', market: 'SA', priceMinor: 9_900, compareAtPriceMinor: null },
      ],
    });
    const invalid = convertMarketPricesFormToInput(
      {
        KW: {
          fixed: true,
          prices: { v1: { price: '1.2345', compareAt: '' }, v2: { price: '5', compareAt: '4' } },
        },
        SA: { fixed: true, prices: { v1: { price: '', compareAt: 'x' } } },
      },
      product,
    );
    expect(invalid).toEqual({
      errors: {
        'KW.v1.price': 'amount',
        'KW.v2.compareAt': 'compareAt',
        'SA.v1.price': 'required',
        'SA.v1.compareAt': 'amount',
        'SA.v2.price': 'required',
      },
    });
  });
});
