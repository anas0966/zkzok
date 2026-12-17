/**
 * The online store's pure rules (P3-03): which language and market a request is for, the
 * price a shopper sees, whether a variant can be bought, texts in the shopper's language
 * with the store's as fallback, and image sources. No database here.
 * @module online-store
 */
import { MEDIA_WIDTHS, type MediaAsset, type MediaUrlBuilder } from '../media/index.ts';
import type {
  MarketCountry,
  PublicStore,
  PublicStoreMarket,
  StoreCurrency,
  StorefrontLanguage,
} from '../stores/index.ts';

/** An amount in a currency's minor unit (ADR-0016). */
export interface StorefrontMoney {
  readonly amountMinor: number;
  readonly currency: StoreCurrency;
}

/** A variant's price, and the higher price it is compared with (a sale), if any. */
export interface StorefrontPrice {
  readonly amount: StorefrontMoney;
  readonly compareAt: StorefrontMoney | null;
}

/** A product's price range, for cards: the lowest and highest, and the lowest's sale. */
export interface StorefrontPriceRange {
  readonly min: StorefrontMoney;
  readonly max: StorefrontMoney;
  readonly compareAt: StorefrontMoney | null;
}

/** An image ready for `<img srcset>` and `<picture>`. */
export interface StorefrontImage {
  readonly id: string;
  readonly alt: string;
  readonly width: number | null;
  readonly height: number | null;
  /** A WebP fallback for `src`. */
  readonly src: string;
  /** `srcset` values by format, from 256 px wide up. */
  readonly srcset: { readonly avif: string; readonly webp: string };
}

/** The widths offered to browsers: small thumbnails are not worth a request. */
const STOREFRONT_IMAGE_WIDTHS = MEDIA_WIDTHS.filter((width) => width >= 256);

/** The width of an image's `src` fallback. */
const FALLBACK_IMAGE_WIDTH = 1024;

/**
 * Picks the language of a request: the one asked for if the store offers it, else the
 * store's default.
 *
 * @param store - The store.
 * @param requested - The language asked for (from the address), if any.
 * @returns The language.
 */
export function chooseStorefrontLocale(
  store: PublicStore,
  requested: string | undefined,
): StorefrontLanguage {
  return store.languages.find((language) => language === requested) ?? store.defaultLanguage;
}

/**
 * Picks the market of a request: the one asked for if the store sells there, else its
 * primary market.
 *
 * @param store - The store (its primary market comes first).
 * @param requested - The market asked for (a country code), if any.
 * @returns The market and its currency.
 * @throws Error when the store has no market (a set-up store always has one).
 */
export function chooseStorefrontMarket(
  store: PublicStore,
  requested: string | undefined,
): PublicStoreMarket {
  const market = store.markets.find((entry) => entry.country === requested) ?? store.markets[0];
  if (!market) throw new Error('A public store has at least one market.');
  return market;
}

/** A variant's prices as saved, and whether it sells without stock. */
export interface PricedVariant {
  readonly id: string;
  readonly priceMinor: number;
  readonly compareAtPriceMinor: number | null;
}

/** A fixed price of a variant in one market, in the market's currency. */
export interface MarketPrice {
  readonly variantId: string;
  readonly market: MarketCountry;
  readonly currency: StoreCurrency;
  readonly priceMinor: number;
  readonly compareAtPriceMinor: number | null;
}

/**
 * Chooses the prices a product's variants show in a market. When every variant has a fixed
 * price there, those are used, in the market's currency; otherwise all show the store's
 * price in its currency (conversion arrives with checkout, phase 4). A product thus never
 * mixes two currencies.
 *
 * @param variants - The product's variants.
 * @param marketPrices - Fixed prices in the market (any of the product's variants).
 * @param storeCurrency - The store's default currency.
 * @returns Each variant's price, by variant id.
 */
export function chooseVariantPrices(
  variants: readonly PricedVariant[],
  marketPrices: readonly MarketPrice[],
  storeCurrency: StoreCurrency,
): Map<string, StorefrontPrice> {
  const fixed = new Map(marketPrices.map((price) => [price.variantId, price]));
  const useMarket = variants.length > 0 && variants.every((variant) => fixed.has(variant.id));
  return new Map(
    variants.map((variant) => {
      const source = useMarket ? fixed.get(variant.id) : undefined;
      const currency = source?.currency ?? storeCurrency;
      const amountMinor = source?.priceMinor ?? variant.priceMinor;
      const compareAtMinor = source ? source.compareAtPriceMinor : variant.compareAtPriceMinor;
      return [
        variant.id,
        {
          amount: { amountMinor, currency },
          // A compare-at price only counts when it is higher (a real sale).
          compareAt:
            compareAtMinor !== null && compareAtMinor > amountMinor
              ? { amountMinor: compareAtMinor, currency }
              : null,
        },
      ];
    }),
  );
}

/**
 * Summarizes a product's variant prices for a card: the lowest and highest, and the sale
 * price the lowest is compared with.
 *
 * @param prices - The variants' prices (one currency, from `chooseVariantPrices`).
 * @returns The range, or null for a product without variants.
 */
export function calculatePriceRange(
  prices: readonly StorefrontPrice[],
): StorefrontPriceRange | null {
  const [first, ...rest] = prices;
  if (!first) return null;
  let lowest = first;
  let highest = first;
  for (const price of rest) {
    if (price.amount.amountMinor < lowest.amount.amountMinor) lowest = price;
    if (price.amount.amountMinor > highest.amount.amountMinor) highest = price;
  }
  return { min: lowest.amount, max: highest.amount, compareAt: lowest.compareAt };
}

/**
 * Tells whether a variant can be bought now: it does not track stock, sells when out, or has
 * units available in the store.
 *
 * @param variant - Whether it tracks stock and sells when out.
 * @param availableUnits - Units available in the store (on hand less reserved).
 * @returns Whether a shopper can buy it.
 */
export function isVariantAvailable(
  variant: { readonly trackQuantity: boolean; readonly continueSellingWhenOutOfStock: boolean },
  availableUnits: number,
): boolean {
  return !variant.trackQuantity || variant.continueSellingWhenOutOfStock || availableUnits > 0;
}

/**
 * Builds an image's sources: AVIF and WebP `srcset`s and a WebP fallback, all signed links of
 * the image service.
 *
 * @param urls - The image service's link builder.
 * @param asset - The stored image.
 * @param alt - Its alternative text in the shopper's language.
 * @returns The image.
 */
export function buildImageSources(
  urls: MediaUrlBuilder,
  asset: MediaAsset,
  alt: string,
): StorefrontImage {
  const buildSrcset = (format: 'avif' | 'webp') =>
    STOREFRONT_IMAGE_WIDTHS.map(
      (width) => `${urls.buildImageUrl(asset.storageKey, { width, format })} ${String(width)}w`,
    ).join(', ');
  return {
    id: asset.id,
    alt,
    width: asset.width,
    height: asset.height,
    src: urls.buildImageUrl(asset.storageKey, { width: FALLBACK_IMAGE_WIDTH, format: 'webp' }),
    srcset: { avif: buildSrcset('avif'), webp: buildSrcset('webp') },
  };
}

/** A product's own texts, in the store's language. */
export interface ProductTexts {
  readonly title: string;
  readonly descriptionHtml: string;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
}

/**
 * Picks each text in the shopper's language, falling back to the store's for any text not
 * translated (empty counts as missing).
 *
 * @param own - The texts in the store's language.
 * @param translated - The translation in the shopper's language, if any.
 * @returns The texts to show.
 */
export function translateProductTexts(
  own: ProductTexts,
  translated: Partial<Record<keyof ProductTexts, string | null>> | undefined,
): ProductTexts {
  // An empty translation counts as missing, like an absent one.
  const readText = (key: keyof ProductTexts) => {
    const value = translated?.[key];
    return value === undefined || value === null || value === '' ? own[key] : value;
  };
  return {
    title: readText('title') ?? own.title,
    descriptionHtml: readText('descriptionHtml') ?? own.descriptionHtml,
    seoTitle: readText('seoTitle'),
    seoDescription: readText('seoDescription'),
  };
}
