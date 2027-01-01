/**
 * The online store's reads (P3-03): the store, product lists, a product, collections. Each
 * runs in one public store transaction (`runInPublicStoreContext`, read only), so only what
 * is on sale is visible, and returns data shaped for the theme: texts in the shopper's
 * language, prices in the market, availability, image sources. Never a cost, a quantity, a
 * location or who made a product.
 * @module online-store
 */
import {
  runInPublicStoreContext,
  runInTenantContext,
  type DatabaseClient,
  type TenantTransaction,
} from '@zkzok/db';
import { z } from 'zod';
import { parseServiceInput } from '../../errors.ts';
import { OnlineStoreError } from './errors.ts';
import {
  COLLECTION_SORT_ORDERS,
  findPublishedProduct,
  findVisibleCollection,
  listOptionNameTranslations,
  listProductTitleTranslations,
  listPublishedProductFacets,
  listPublishedProducts,
  listPublishedVariants,
  listPublishedVariantProducts,
  listVariantMarketPrices,
  listVisibleCollections,
  type CollectionSortOrder,
  type ProductDetails,
  type ProductFilters,
  type ProductSearch,
  type PublishedProductRow,
  type VisibleCollection,
  listPublishedProductPaths,
  listVisibleCollectionPaths,
} from '../catalog/index.ts';
import { calculateAvailable, readStoreStock } from '../inventory/index.ts';
import { listReadyMedia, type MediaUrlBuilder } from '../media/index.ts';
import {
  readPublicStore,
  type PublicStore,
  type PublicStoreMarket,
  type StoreCurrency,
  type StorefrontLanguage,
} from '../stores/index.ts';
import {
  buildImageSources,
  chooseVariantPrices,
  isVariantAvailable,
  translateProductTexts,
  chooseStorefrontLocale,
  chooseStorefrontMarket,
  calculatePriceRange,
  type StorefrontImage,
  type StorefrontPrice,
  type StorefrontPriceRange,
} from './rules.ts';
import {
  convertShopperFilters,
  describeProductFacets,
  readProductFilters,
  type ShopperFilters,
  type StorefrontFacets,
} from './product-filters.ts';
import { findContentPageByHandle } from './content-pages.ts';
import { readStoreMenus, type StorefrontMenus } from './menus.ts';
import {
  readTrackerCategory,
  type ConsentCategory,
  type TrackerProvider,
} from './tracker-rules.ts';
import { createPasswordAccess, readPreferencesRow, readStorePasswordHash } from './preferences.ts';
import { findRedirectForPaths, recordRedirectVisit } from './redirects.ts';
import { storePages, type LocalizedTexts } from './schema.ts';
import { verifyStoreAccessToken } from './store-access.ts';
import { translateContentPage, type StorefrontContentPage } from './page-rules.ts';
import { verifyThemePreviewToken } from './preview.ts';
import { normalizeRedirectPath } from './redirect-rules.ts';
import { readPublishedTheme, readThemePreview } from './themes.ts';
import {
  chooseLocalizedText,
  listThemeSettingsMedia,
  translateThemeSettings,
  type PublicThemeSettings,
} from './theme-settings.ts';

/** What the online store's reads need. */
export interface OnlineStoreDependencies {
  /** The database (app role); reads run in the public context. */
  readonly database: DatabaseClient;
  /** Signed image links (imgproxy). */
  readonly urls: MediaUrlBuilder;
  /** The key theme previews are signed with (ADR-0022); without it no preview is shown. */
  readonly previewKey?: Buffer;
  /** The key password access tokens are signed with (P3-06d); without it nobody gets in. */
  readonly accessKey?: Buffer;
  /** The search engine (P5-11, ADR-0034); without it, or when it fails, the database searches. */
  readonly productSearch?: ProductSearch;
}

export { OnlineStoreError, type OnlineStoreErrorCode } from './errors.ts';

/** The most products a page may hold. */
const MAX_PAGE_SIZE = 48;

/** Products per page when the request does not say. */
const DEFAULT_PAGE_SIZE = 24;

/** The language and market a request asks for. */
const SHOPPER_CHOICE = z.object({
  locale: z.string().max(10).optional(),
  market: z.string().max(10).optional(),
  /** A theme preview token (ADR-0022); checked, never trusted. */
  preview: z.string().max(300).optional(),
  /** A password access token (P3-06d); checked, never trusted. */
  access: z.string().max(300).optional(),
});

/** What a product list request may ask. */
const PRODUCT_LIST_REQUEST = SHOPPER_CHOICE.extend({
  q: z.string().trim().max(100).optional(),
  sort: z.enum(COLLECTION_SORT_ORDERS).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

/** A product or collection address. */
const HANDLE = z.string().min(1).max(255);

/** The language and market a shopper asked for. */
export type ShopperChoice = z.input<typeof SHOPPER_CHOICE>;

/**
 * A product list request: search, order and page, in a language and market, and the
 * shopper's `filter.*` parameters (P3-05b, read by `readProductFilters`).
 */
export type ProductListRequest = z.input<typeof PRODUCT_LIST_REQUEST> &
  Readonly<Record<`filter.${string}`, string | readonly string[] | undefined>>;

/**
 * Validates a request, naming the first field at fault.
 *
 * @param schema - The schema.
 * @param input - The request.
 * @returns The parsed request.
 * @throws OnlineStoreError `VALIDATION` naming the field.
 * @see parseServiceInput - the shared validation.
 */
function parseOnlineStoreInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  return parseServiceInput(schema, input, (field) => new OnlineStoreError('VALIDATION', field));
}

/** The store as the theme shows it, in the request's language and market. */
export interface StorefrontStore {
  readonly id: string;
  readonly name: string;
  readonly locale: StorefrontLanguage;
  readonly locales: readonly StorefrontLanguage[];
  readonly defaultLocale: StorefrontLanguage;
  readonly market: PublicStoreMarket;
  readonly markets: readonly PublicStoreMarket[];
  /** The published theme settings in the request's language (P3-04b); version null before any. */
  readonly theme: {
    readonly version: number | null;
    readonly settings: PublicThemeSettings;
    /** Whether these are the draft's settings, for a valid preview (ADR-0022). */
    readonly preview: boolean;
  };
  /** The header's and the footer's menus (P3-06c), with the links the shopper may follow. */
  readonly menus: StorefrontMenus;
  /** Whether the store asks for its password before showing anything (P3-06d). */
  readonly locked: boolean;
  /** Whether billing closed the store (P5-12): it shows "back soon" and sells nothing. */
  readonly closed: boolean;
  /** The home page's listing, the shared links' image and the password page's message. */
  readonly preferences: {
    readonly home: { readonly title: string | null; readonly description: string | null };
    readonly shareImage: StorefrontImage | null;
    readonly passwordMessage: string | null;
    /** The trackers that run once the shopper agrees (P3-06e, ADR-0024). */
    readonly trackers: readonly StorefrontTracker[];
  };
}

/** A turned-on tracker as the storefront loads it, after consent. */
export interface StorefrontTracker {
  readonly provider: TrackerProvider;
  readonly id: string;
  readonly category: ConsentCategory;
}

/** A product card (lists, search, collections). */
export interface StorefrontProductCard {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  readonly vendor: string | null;
  readonly image: StorefrontImage | null;
  readonly price: StorefrontPriceRange | null;
  readonly available: boolean;
}

/** A page of product cards. */
export interface StorefrontProductPage {
  readonly items: readonly StorefrontProductCard[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly pageCount: number;
}

/** One of a product's options with its values in the shopper's language. */
export interface StorefrontOption {
  readonly name: string;
  /** `value` is what variants hold (stable for selection); `label` is shown. */
  readonly values: readonly { readonly value: string; readonly label: string }[];
}

/** One of a product's variants. */
export interface StorefrontVariant {
  readonly id: string;
  /** Its option values, as `StorefrontOption.values[].value`. */
  readonly optionValues: readonly string[];
  /** Its option labels joined, e.g. "أزرق / M". */
  readonly title: string;
  readonly sku: string | null;
  readonly price: StorefrontPrice;
  readonly available: boolean;
}

/** A product page's data. */
export interface StorefrontProduct {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  /** Sanitized when saved (ADR-0016). */
  readonly descriptionHtml: string;
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly seo: { readonly title: string; readonly description: string | null };
  readonly options: readonly StorefrontOption[];
  readonly variants: readonly StorefrontVariant[];
  readonly images: readonly StorefrontImage[];
  readonly price: StorefrontPriceRange | null;
  readonly available: boolean;
}

/** A variant as a cart line shows it (P4-04): its product, price, and the units on sale. */
export interface StorefrontCartVariant {
  readonly id: string;
  readonly productId: string;
  readonly productHandle: string;
  readonly productTitle: string;
  /** Its option labels joined ("Blue / M"); empty for a product without options. */
  readonly title: string;
  readonly image: StorefrontImage | null;
  readonly price: StorefrontPrice;
  readonly available: boolean;
  /** The units a shopper may buy, or `null` when the variant sells without counting. */
  readonly availableUnits: number | null;
  /** Its weight, for live shipping rates (P5-08); `null` when not set. */
  readonly weightGrams: number | null;
}

/** A cart's variants with the market they are priced in (P4-04). */
export interface StorefrontCartVariants {
  /** The shopper's market: its country and the currency of the prices. */
  readonly market: PublicStoreMarket;
  /** The store's own currency (shipping amounts are in it, P4-03c). */
  readonly storeCurrency: StoreCurrency;
  readonly variants: readonly StorefrontCartVariant[];
}

/** A collection as lists and its page show it (in the store's language: no translations yet). */
export interface StorefrontCollection {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  readonly descriptionHtml: string;
  readonly seo: { readonly title: string; readonly description: string | null };
  readonly image: StorefrontImage | null;
}

/** The store and the shopper's language and market, inside one public transaction. */
interface ShopperContext {
  readonly tx: TenantTransaction;
  readonly storeId: string;
  readonly store: PublicStore;
  readonly locale: StorefrontLanguage;
  readonly market: PublicStoreMarket;
  readonly urls: MediaUrlBuilder;
}

/**
 * Runs a read in the store's public context, once the store is known to be public.
 *
 * @param dependencies - Database and image links.
 * @param storeId - The store (from the host table).
 * @param choice - The language and market asked for.
 * @param work - The read.
 * @returns What it returns, or null when the store is not public.
 * @throws OnlineStoreError for a malformed store id.
 */
async function runShopperRead<T>(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  choice: { readonly locale?: string | undefined; readonly market?: string | undefined },
  work: (context: ShopperContext) => Promise<T>,
): Promise<T | null> {
  if (!z.uuid().safeParse(storeId).success) throw new OnlineStoreError('VALIDATION', 'storeId');
  return runInPublicStoreContext(dependencies.database, storeId, async (tx) => {
    const store = await readPublicStore(tx);
    if (!store) return null;
    return work({
      tx,
      storeId,
      store,
      locale: chooseStorefrontLocale(store, choice.locale),
      market: chooseStorefrontMarket(store, choice.market),
      urls: dependencies.urls,
    });
  });
}

/**
 * Sums the units available in the store for some variants.
 *
 * @param context - The shopper's context.
 * @param variantIds - The variants.
 * @returns Available units by variant (absent means none).
 * @see calculateAvailable - one level's units.
 */
async function readAvailableUnits(
  context: ShopperContext,
  variantIds: readonly string[],
): Promise<Map<string, number>> {
  if (variantIds.length === 0) return new Map();
  const rows = await readStoreStock(context.tx, context.storeId, { variantIds });
  const units = new Map<string, number>();
  for (const { level } of rows) {
    units.set(level.variantId, (units.get(level.variantId) ?? 0) + calculateAvailable(level));
  }
  return units;
}

/**
 * Turns listed products into cards: titles in the shopper's language, prices in the market,
 * availability and cover image.
 *
 * @param context - The shopper's context.
 * @param rows - The products.
 * @returns The cards, in the same order.
 */
async function buildProductCards(
  context: ShopperContext,
  rows: readonly PublishedProductRow[],
): Promise<StorefrontProductCard[]> {
  const productIds = rows.map((row) => row.id);
  const variants = await listPublishedVariants(context.tx, productIds);
  const variantIds = variants.map((variant) => variant.id);
  const [marketPrices, units, titles] = await Promise.all([
    listVariantMarketPrices(context.tx, variantIds, context.market.country),
    readAvailableUnits(context, variantIds),
    context.locale === context.store.defaultLanguage
      ? Promise.resolve(new Map<string, string>())
      : listProductTitleTranslations(context.tx, productIds, context.locale),
  ]);
  return rows.map((row) => {
    const own = variants.filter((variant) => variant.productId === row.id);
    const prices = chooseVariantPrices(
      own,
      marketPrices.filter((price) => own.some((variant) => variant.id === price.variantId)),
      context.store.defaultCurrency,
    );
    return {
      id: row.id,
      handle: row.handle,
      title: titles.get(row.id) ?? row.title,
      vendor: row.vendor,
      image: row.cover ? buildImageSources(context.urls, row.cover, row.cover.alt) : null,
      price: calculatePriceRange([...prices.values()]),
      available: own.some((variant) => isVariantAvailable(variant, units.get(variant.id) ?? 0)),
    };
  });
}

/**
 * The market whose shown price filters use: the shopper's, and the store's own currency for
 * products without a price there.
 *
 * @param context - The shopper's context.
 * @returns The market.
 */
function describeShownPriceMarket(context: ShopperContext) {
  return {
    market: context.market.country,
    currency: context.market.currency,
    storeCurrency: context.store.defaultCurrency,
  };
}

/**
 * Counts a collection's products beside each filter value, described in the shopper's
 * language (option names translated where products translate them).
 *
 * @param context - The shopper's context.
 * @param visible - The collection.
 * @param shopper - The shopper's filters, as sent.
 * @param filters - The same, for the catalog.
 * @returns The filters to show.
 * @see listPublishedProductFacets - the counts.
 */
async function readCollectionFacets(
  context: ShopperContext,
  visible: VisibleCollection,
  shopper: ShopperFilters,
  filters: ProductFilters,
): Promise<StorefrontFacets> {
  const { collection } = visible;
  const facets = await listPublishedProductFacets(context.tx, {
    membership: { ...collection, collectionId: collection.id },
    filters,
    market: describeShownPriceMarket(context),
  });
  const names = [...facets.options, ...shopper.options].map((option) => option.name);
  const translations =
    context.locale === context.store.defaultLanguage
      ? new Map()
      : await listOptionNameTranslations(context.tx, context.locale, names);
  return describeProductFacets(facets, shopper, translations, context.market.currency);
}

/**
 * Reads a page of published products as cards.
 *
 * @param context - The shopper's context.
 * @param request - Search, order and page.
 * @param collection - Only this collection's products (its order by default).
 * @param filters - The shopper's filters (P3-05b).
 * @param searchIds - The search engine's products for `q`, most relevant first (P5-11).
 * @returns The page.
 */
async function readProductPage(
  context: ShopperContext,
  request: z.output<typeof PRODUCT_LIST_REQUEST>,
  collection?: VisibleCollection,
  filters: ProductFilters = {},
  searchIds?: readonly string[] | null,
): Promise<StorefrontProductPage> {
  const sortOrder: CollectionSortOrder =
    request.sort ?? collection?.collection.sortOrder ?? 'created_desc';
  const { total, items } = await listPublishedProducts(context.tx, {
    ...(request.q ? { search: request.q } : {}),
    // No order asked: the most relevant first.
    ...(searchIds ? { searchIds: { ids: searchIds, relevance: !request.sort } } : {}),
    ...(collection ? { collection: collection.collection } : {}),
    filters: { chosen: filters, market: describeShownPriceMarket(context) },
    sortOrder,
    offset: (request.page - 1) * request.pageSize,
    limit: request.pageSize,
  });
  return {
    items: await buildProductCards(context, items),
    total,
    page: request.page,
    pageSize: request.pageSize,
    pageCount: Math.ceil(total / request.pageSize),
  };
}

/**
 * Shapes a visible collection for the theme.
 *
 * @param context - The shopper's context.
 * @param visible - The collection and its image.
 * @returns The collection.
 */
function describeCollection(
  context: ShopperContext,
  visible: VisibleCollection,
): StorefrontCollection {
  const { collection, image } = visible;
  return {
    id: collection.id,
    handle: collection.handle,
    title: collection.title,
    descriptionHtml: collection.descriptionHtml,
    seo: {
      title: collection.seoTitle ?? collection.title,
      description: collection.seoDescription,
    },
    image: image ? buildImageSources(context.urls, image, image.alt) : null,
  };
}

/**
 * Tells whether a request carries a valid preview of this store (ADR-0022): the platform has
 * a key, and the token is the store's and not expired. Anything else shows what is public.
 *
 * @param dependencies - The platform's preview key, if any.
 * @param token - The token the request carries, if any.
 * @param storeId - The store.
 * @returns True for a valid preview.
 * @see verifyThemePreviewToken - the check.
 */
function isThemePreviewAllowed(
  dependencies: OnlineStoreDependencies,
  token: string | undefined,
  storeId: string,
): boolean {
  return Boolean(
    token &&
    dependencies.previewKey &&
    verifyThemePreviewToken(dependencies.previewKey, token, storeId),
  );
}

/**
 * Reads the public store in the shopper's language and market, with its published theme
 * settings (P3-04b), or its draft's for a valid preview token (P3-06a, ADR-0022).
 *
 * @param dependencies - Database and image links.
 * @param storeId - The store.
 * @param choice - The language and market asked for (the store's defaults otherwise).
 * @returns The store, or null when it is not public.
 * @throws OnlineStoreError `storeId`, `locale`, `market`.
 */
export async function readOnlineStore(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  choice: ShopperChoice = {},
): Promise<StorefrontStore | null> {
  const parsed = parseOnlineStoreInput(SHOPPER_CHOICE, choice);
  // A valid preview shows the draft; anything else (no key, a bad or old token) the published.
  const previewing = isThemePreviewAllowed(dependencies, parsed.preview, storeId);
  const draft = previewing ? await readThemePreview(dependencies.database, storeId) : null;
  // A visitor's access token is checked against the password's hash (never public).
  const passwordHash =
    parsed.access && dependencies.accessKey
      ? await readStorePasswordHash(dependencies.database, storeId)
      : null;
  const admitted =
    previewing ||
    Boolean(
      parsed.access &&
      dependencies.accessKey &&
      passwordHash &&
      verifyStoreAccessToken(dependencies.accessKey, parsed.access, storeId, passwordHash),
    );
  return runShopperRead(dependencies, storeId, parsed, async (context) => {
    const published = draft ? null : await readPublishedTheme(context.tx);
    const settings = draft?.settings ?? published?.settings ?? {};
    const images =
      draft?.images ?? (await listReadyMedia(context.tx, listThemeSettingsMedia(settings)));
    const preferences = await readPreferencesRow(context.tx);
    const [shareImage] = preferences.shareImageId
      ? await listReadyMedia(context.tx, [preferences.shareImageId])
      : [];
    const readText = (texts: LocalizedTexts) =>
      chooseLocalizedText(texts, context.locale, context.store.defaultLanguage);
    return {
      id: context.store.id,
      name: context.store.name,
      locale: context.locale,
      locales: context.store.languages,
      defaultLocale: context.store.defaultLanguage,
      market: context.market,
      markets: context.store.markets,
      menus: await readStoreMenus(context.tx, context.locale, context.store.defaultLanguage),
      locked: preferences.passwordEnabled && !admitted,
      closed: context.store.closed,
      preferences: {
        home: {
          title: readText(preferences.homeTitle),
          description: readText(preferences.homeDescription),
        },
        shareImage: shareImage ? buildImageSources(context.urls, shareImage, shareImage.alt) : null,
        passwordMessage: readText(preferences.passwordMessage),
        trackers: preferences.trackers
          .filter((tracker) => tracker.enabled)
          .map((tracker) => ({
            provider: tracker.provider,
            id: tracker.trackerId,
            category: readTrackerCategory(tracker.provider),
          })),
      },
      theme: {
        version: published?.version ?? null,
        preview: draft !== null,
        settings: translateThemeSettings(
          settings,
          context.locale,
          context.store.defaultLanguage,
          new Map(
            images.map((asset) => [asset.id, buildImageSources(context.urls, asset, asset.alt)]),
          ),
        ),
      },
    };
  });
}

/**
 * Lists published products as cards: a search (the engine's, P5-11; else the database's,
 * Arabic folded, P2-12), an order, a page. The engine is asked before the store's read
 * opens, so no transaction waits on it.
 *
 * @param dependencies - Database, image links and the search engine.
 * @param storeId - The store.
 * @param request - Language, market, search, order and page.
 * @returns The page, or null when the store is not public.
 * @throws OnlineStoreError naming a malformed field.
 * @see listPublishedProducts - the catalog's read.
 */
export async function listOnlineStoreProducts(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  request: ProductListRequest = {},
): Promise<StorefrontProductPage | null> {
  const parsed = parseOnlineStoreInput(PRODUCT_LIST_REQUEST, request);
  const shopper = readProductFilters(request);
  const searchIds = parsed.q
    ? await dependencies.productSearch?.findProductIds(storeId, parsed.q, 'storefront')
    : null;
  return runShopperRead(dependencies, storeId, parsed, (context) =>
    readProductPage(
      context,
      parsed,
      undefined,
      convertShopperFilters(shopper, context.market.currency),
      searchIds,
    ),
  );
}

/**
 * Reads a product page: texts and options in the shopper's language (the store's where not
 * translated), each variant's price in the market and availability, and its images.
 *
 * @param dependencies - Database and image links.
 * @param storeId - The store.
 * @param handle - The product's address.
 * @param choice - Language and market.
 * @returns The product, or null when the store or the product is not public.
 * @throws OnlineStoreError naming a malformed field.
 * @see findPublishedProduct - the catalog's read.
 */
export async function findOnlineStoreProduct(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  handle: string,
  choice: ShopperChoice = {},
): Promise<StorefrontProduct | null> {
  const parsedHandle = parseOnlineStoreInput(HANDLE, handle);
  const parsed = parseOnlineStoreInput(SHOPPER_CHOICE, choice);
  const found = await runShopperRead(dependencies, storeId, parsed, async (context) => {
    const details = await findPublishedProduct(context.tx, parsedHandle);
    if (!details) return null;
    const units = await readAvailableUnits(
      context,
      details.variants.map((variant) => variant.id),
    );
    return describeStorefrontProduct(context, details, units);
  });
  return found;
}

/**
 * Describes a published product for the shopper: its texts and option labels in their
 * language, its variants priced in their market with whether each is available.
 *
 * @param context - The shopper's context.
 * @param details - The product's details.
 * @param units - Available units by variant.
 * @returns The product.
 * @see findOnlineStoreProduct - a product page.
 * @see listOnlineStoreVariants - a cart's variants.
 */
function describeStorefrontProduct(
  context: ShopperContext,
  details: ProductDetails,
  units: ReadonlyMap<string, number>,
): StorefrontProduct {
  const translation = details.translations.find((candidate) => candidate.locale === context.locale);
  const texts = translateProductTexts(details.product, translation);
  const options: StorefrontOption[] = details.options.map((option) => {
    const translated = translation?.options[option.id];
    return {
      name: translated?.name ?? option.name,
      values: option.values.map((value) => ({
        value,
        label: translated?.values?.[value] ?? value,
      })),
    };
  });
  const readOptionLabel = (position: number, value: string) =>
    options[position]?.values.find((entry) => entry.value === value)?.label ?? value;
  const prices = chooseVariantPrices(
    details.variants,
    details.marketPrices.filter((price) => price.market === context.market.country),
    context.store.defaultCurrency,
  );
  const variants = details.variants.flatMap((variant) => {
    const price = prices.get(variant.id);
    return price
      ? [
          {
            id: variant.id,
            optionValues: variant.optionValues,
            title: variant.optionValues
              .map((value, index) => readOptionLabel(index, value))
              .join(' / '),
            sku: variant.sku,
            price,
            available: isVariantAvailable(variant, units.get(variant.id) ?? 0),
          },
        ]
      : [];
  });
  return {
    id: details.product.id,
    handle: details.product.handle,
    title: texts.title,
    descriptionHtml: texts.descriptionHtml,
    vendor: details.product.vendor,
    productType: details.product.productType,
    tags: details.product.tags,
    seo: { title: texts.seoTitle ?? texts.title, description: texts.seoDescription },
    options,
    variants,
    images: details.media.map((asset) =>
      buildImageSources(context.urls, asset, translation?.mediaAlt[asset.id] ?? asset.alt),
    ),
    price: calculatePriceRange(variants.map((variant) => variant.price)),
    available: variants.some((variant) => variant.available),
  };
}

/**
 * Reads some variants for a cart (P4-04): each published one with its product's title and
 * address in the shopper's language, its first image, its price in their market and the
 * units on sale. Variants of products that are not on sale, or of another store, are left
 * out; the rest keep the order asked.
 *
 * @param dependencies - Database and image links.
 * @param storeId - The store.
 * @param variantIds - The variants (at most 100).
 * @param choice - Language and market.
 * @returns The market and the variants found, or null when the store is not public.
 * @throws OnlineStoreError naming a malformed field.
 * @see findOnlineStoreProduct - the same description, for a product page.
 */
export async function listOnlineStoreVariants(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  variantIds: readonly string[],
  choice: ShopperChoice = {},
): Promise<StorefrontCartVariants | null> {
  const ids = parseOnlineStoreInput(z.array(z.uuid()).max(100), variantIds);
  const parsed = parseOnlineStoreInput(SHOPPER_CHOICE, choice);
  const found = await runShopperRead(dependencies, storeId, parsed, async (context) => {
    const productDetails = await listPublishedVariantProducts(context.tx, ids);
    const units = await readAvailableUnits(
      context,
      productDetails.flatMap((details) => details.variants.map((variant) => variant.id)),
    );
    const variants = new Map<string, StorefrontCartVariant>();
    for (const details of productDetails) {
      const product = describeStorefrontProduct(context, details, units);
      for (const variant of product.variants) {
        const row = details.variants.find((candidate) => candidate.id === variant.id);
        const counted = row?.trackQuantity === true && !row.continueSellingWhenOutOfStock;
        variants.set(variant.id, {
          id: variant.id,
          productId: product.id,
          productHandle: product.handle,
          productTitle: product.title,
          title: details.options.length > 0 ? variant.title : '',
          image: product.images[0] ?? null,
          price: variant.price,
          available: variant.available,
          availableUnits: counted ? Math.max(0, units.get(variant.id) ?? 0) : null,
          weightGrams: row?.weightGrams ?? null,
        });
      }
    }
    return {
      market: context.market,
      storeCurrency: context.store.defaultCurrency,
      variants: ids.flatMap((id) => {
        const variant = variants.get(id);
        return variant ? [variant] : [];
      }),
    };
  });
  return found;
}

/**
 * Lists the visible collections.
 *
 * @param dependencies - Database and image links.
 * @param storeId - The store.
 * @param choice - Language and market.
 * @returns The collections, or null when the store is not public.
 * @throws OnlineStoreError naming a malformed field.
 */
export async function listOnlineStoreCollections(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  choice: ShopperChoice = {},
): Promise<StorefrontCollection[] | null> {
  const parsed = parseOnlineStoreInput(SHOPPER_CHOICE, choice);
  return runShopperRead(dependencies, storeId, parsed, async (context) =>
    (await listVisibleCollections(context.tx)).map((visible) =>
      describeCollection(context, visible),
    ),
  );
}

/**
 * Reads a collection page: the collection, a page of its published products (in its own order
 * unless another is asked) narrowed by the shopper's filters, and the counts beside each
 * filter value (P3-05b).
 *
 * @param dependencies - Database and image links.
 * @param storeId - The store.
 * @param handle - The collection's address.
 * @param request - Language, market, search, order and page.
 * @returns The collection and products, or null when the store or the collection is not public.
 * @throws OnlineStoreError naming a malformed field.
 */
export async function findOnlineStoreCollection(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  handle: string,
  request: ProductListRequest = {},
): Promise<{
  collection: StorefrontCollection;
  products: StorefrontProductPage;
  facets: StorefrontFacets;
} | null> {
  const parsedHandle = parseOnlineStoreInput(HANDLE, handle);
  const parsed = parseOnlineStoreInput(PRODUCT_LIST_REQUEST, request);
  const shopper = readProductFilters(request);
  const found = await runShopperRead(dependencies, storeId, parsed, async (context) => {
    const visible = await findVisibleCollection(context.tx, parsedHandle);
    if (!visible) return null;
    const filters = convertShopperFilters(shopper, context.market.currency);
    const [products, facets] = await Promise.all([
      readProductPage(context, parsed, visible, filters),
      readCollectionFacets(context, visible, shopper, filters),
    ]);
    return { collection: describeCollection(context, visible), products, facets };
  });
  return found;
}

/**
 * Reads a content page by its address (P3-06b) in the shopper's language: a visible one, or,
 * with a valid preview of the store (ADR-0022), a hidden or scheduled one too.
 *
 * @param dependencies - Database, image links and the preview key.
 * @param storeId - The store.
 * @param handle - The page's address.
 * @param choice - The language and market asked for, and a preview token.
 * @returns The page and whether it is a preview, or null when the store is not public or the
 *   page is not there (for the shopper).
 * @throws OnlineStoreError naming a malformed field.
 * @see translateContentPage - the texts in the shopper's language.
 */
export async function findOnlineStoreContentPage(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  handle: string,
  choice: ShopperChoice = {},
): Promise<{ page: StorefrontContentPage; preview: boolean } | null> {
  const parsedHandle = parseOnlineStoreInput(HANDLE, handle);
  const parsed = parseOnlineStoreInput(SHOPPER_CHOICE, choice);
  const preview = isThemePreviewAllowed(dependencies, parsed.preview, storeId);
  // A preview reads in the store's own context (hidden pages are never public).
  const previewed = preview
    ? await runInTenantContext(dependencies.database, { storeId }, (tx) =>
        findContentPageByHandle(tx, parsedHandle),
      )
    : null;
  const found = await runShopperRead(dependencies, storeId, parsed, async (context) => {
    const page = previewed ?? (await findContentPageByHandle(context.tx, parsedHandle));
    if (!page) return null;
    return {
      page: translateContentPage(page, context.locale, context.store.defaultLanguage),
      preview,
    };
  });
  return found;
}

/** What a sitemap file lists (P3-09). */
export const SITEMAP_KINDS = ['pages', 'collections', 'products'] as const;

/** One sitemap file's kind. */
export type SitemapKind = (typeof SITEMAP_KINDS)[number];

/** Products in one sitemap file (Google allows 50,000; smaller files stay quick to read). */
export const SITEMAP_PAGE_SIZE = 2000;

/** An address of a sitemap, without a language prefix, and when it changed if known. */
export interface SitemapEntry {
  readonly path: string;
  readonly updatedAt: Date | null;
}

/**
 * Lists one sitemap file's addresses (P3-09): the home page and the visible content pages,
 * the visible collections, or a page of the published products. A store shoppers cannot see,
 * or one behind its password, has none.
 *
 * @param dependencies - The database.
 * @param storeId - The store.
 * @param kind - The file's kind.
 * @param page - The products' page, from 1.
 * @returns The addresses and how many pages of products there are, or null.
 * @throws OnlineStoreError `storeId`.
 */
export async function listSitemapEntries(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  kind: SitemapKind,
  page = 1,
): Promise<{ readonly entries: SitemapEntry[]; readonly productPages: number } | null> {
  return runShopperRead(dependencies, storeId, {}, async (context) => {
    if ((await readPreferencesRow(context.tx)).passwordEnabled) return null;
    const products = await listPublishedProductPaths(context.tx, {
      offset: (Math.max(1, page) - 1) * SITEMAP_PAGE_SIZE,
      limit: kind === 'products' ? SITEMAP_PAGE_SIZE : 0,
    });
    const productPages = Math.max(1, Math.ceil(products.total / SITEMAP_PAGE_SIZE));
    if (kind === 'products') {
      return {
        productPages,
        entries: products.items.map((item) => ({
          path: `/products/${item.handle}`,
          updatedAt: item.updatedAt,
        })),
      };
    }
    if (kind === 'collections') {
      const rows = await listVisibleCollectionPaths(context.tx);
      return {
        productPages,
        entries: rows.map((row) => ({
          path: `/collections/${row.handle}`,
          updatedAt: row.updatedAt,
        })),
      };
    }
    const pages = await context.tx
      .select({ handle: storePages.handle, updatedAt: storePages.updatedAt })
      .from(storePages)
      .orderBy(storePages.handle);
    return {
      productPages,
      entries: [
        { path: '/', updatedAt: null },
        ...pages.map((row) => ({ path: `/pages/${row.handle}`, updatedAt: row.updatedAt })),
      ],
    };
  });
}

/**
 * Finds where a path no page answers redirects (P3-06d), and counts the visit. The path is
 * tried as asked, then without a store language's prefix; a match without it keeps the prefix
 * on a target of the store's own.
 *
 * @param dependencies - The database.
 * @param storeId - The store.
 * @param path - The path asked (decoded or not).
 * @returns Where to send the shopper, or null when no redirect matches (or the store is not
 *   public).
 * @throws OnlineStoreError `storeId`.
 */
export async function resolveStoreRedirect(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  path: string,
): Promise<{ readonly location: string } | null> {
  const asked = normalizeRedirectPath(path.slice(0, 2048));
  if (asked === null) return null;
  const found = await runShopperRead(dependencies, storeId, {}, async (context) => {
    const [, first = '', ...rest] = asked.split('/');
    const prefixed =
      first !== context.store.defaultLanguage &&
      (context.store.languages as readonly string[]).includes(first);
    const bare = prefixed ? `/${rest.join('/')}` : null;
    const redirect = await findRedirectForPaths(context.tx, bare ? [asked, bare] : [asked]);
    if (!redirect) return null;
    const keepPrefix = redirect.fromPath === bare && redirect.toPath.startsWith('/');
    return {
      id: redirect.id,
      location: keepPrefix ? `/${first}${redirect.toPath}` : redirect.toPath,
    };
  });
  if (!found) return null;
  await recordRedirectVisit(dependencies.database, storeId, found.id);
  return { location: found.location };
}

/**
 * Lets a visitor into a password-protected store (P3-06d): the password checked, and an
 * access token for the Worker's cookie.
 *
 * @param dependencies - The database and the access key.
 * @param storeId - The store.
 * @param password - The password typed.
 * @returns The token and when it expires, or null for a wrong password, a store that is not
 *   public, or a platform without an access key.
 * @throws OnlineStoreError `storeId`.
 */
export async function requestStoreAccess(
  dependencies: OnlineStoreDependencies,
  storeId: string,
  password: string,
): Promise<{ readonly token: string; readonly expiresAt: Date } | null> {
  const { accessKey } = dependencies;
  if (!accessKey) return null;
  const open = await runShopperRead(dependencies, storeId, {}, () => Promise.resolve(true));
  if (!open) return null;
  return createPasswordAccess(dependencies.database, accessKey, storeId, password);
}
