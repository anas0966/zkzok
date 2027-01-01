/**
 * Builds a storefront page (P3-04a): reads the store, finds the page the path asks for, reads
 * its data from the platform with the navigation's collections, and renders the theme's
 * template with links in the page's language.
 * @module storefront
 */
import type { TrackerProvider } from '@zkzok/core/online-store/trackers';
import type {
  StorefrontTracker,
  StorefrontCollection,
  StorefrontPrice,
  StorefrontProduct,
  StorefrontProductCard,
  StorefrontProductPage,
} from '@zkzok/core/online-store';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import { formatLanguageName, formatRegionName } from '@zkzok/i18n';
import { getTextDirection, type SupportedLocale } from '@zkzok/i18n/locales';
import type {
  PlatformApiClient,
  PlatformStore,
  ProductListOptions,
  ShopperChoice,
} from './platform-api.ts';
import { describeCollectionFilters, readStorefrontFilters } from './collection-filters.ts';
import { buildMarketChoiceUrl } from './market.ts';
import { buildNavigation } from './navigation.ts';
import {
  buildBreadcrumbData,
  buildPageLinks,
  buildProductStructuredData,
  buildStoreStructuredData,
  encodeStructuredData,
} from './seo.ts';
import {
  buildLocalePrefix,
  isStoreShut,
  readStorefrontRoute,
  type ThemePageName,
} from './routes.ts';
import { chooseInitialVariant, describeOptionChoices } from './variant-selection.ts';
import {
  buildAccentStyle,
  hashInlineStyle,
  readThemeStyleHash,
  renderThemePage,
  translateThemeText,
  type Theme,
} from './theme.ts';

/** A rendered storefront page. */
export interface StorefrontPage {
  readonly status: number;
  readonly locale: SupportedLocale;
  readonly html: string;
  /** The fingerprints of the page's inline stylesheets, for its policy. */
  readonly styleHashes: readonly string[];
  /** The trackers the page may load after consent (P3-06e): their hosts join its policy. */
  readonly trackers: readonly TrackerProvider[];
}

/** Products per page on collection and search pages. */
const LISTING_PAGE_SIZE = 24;

/** New arrivals on the home page. */
const FEATURED_COUNT = 8;

/** Other products under a product page and the not-found page. */
const RELATED_COUNT = 4;

/** The orders a search offers (a collection also offers its own, "featured"). */
const SEARCH_SORTS = ['created_desc', 'price_asc', 'price_desc', 'title_asc'] as const;

/** A collection's own order: no `sort` sent, so the collection decides. */
const FEATURED_SORT = 'featured';

/** A search's own order (P5-11): no `sort` sent, so the most relevant come first. */
const RELEVANCE_SORT = 'relevance';

/** The longest search accepted, as the platform's. */
const MAX_QUERY_LENGTH = 100;

/** A page's own objects, its template, status, and title and description. */
interface PageContent {
  readonly page: ThemePageName;
  readonly status: number;
  readonly title: string;
  readonly description?: string | null;
  readonly objects: Readonly<Record<string, unknown>>;
  /** What search engines read of it (P3-09): the structured data, by page's canonical address. */
  readonly structuredData?: (canonical: string, home: string) => readonly unknown[];
  /** Whether search engines should leave it out of their results (search, P3-09). */
  readonly noindex?: boolean;
}

/** How a page's links are built in its language. */
interface PageLinks {
  /** `''` for the store's default language, `/en` otherwise. */
  readonly prefix: string;
}

/**
 * Adds its address to a product card.
 *
 * @param links - The page's links.
 * @param card - The card.
 * @returns The card with `url`.
 */
function addProductUrl<T extends { readonly handle: string }>(
  links: PageLinks,
  card: T,
): T & { url: string } {
  return { ...card, url: `${links.prefix}/products/${encodeURIComponent(card.handle)}` };
}

/**
 * Adds its address to a collection.
 *
 * @param links - The page's links.
 * @param collection - The collection.
 * @returns The collection with `url`.
 */
function addCollectionUrl(
  links: PageLinks,
  collection: StorefrontCollection,
): StorefrontCollection & { url: string } {
  return {
    ...collection,
    url: `${links.prefix}/collections/${encodeURIComponent(collection.handle)}`,
  };
}

/**
 * Reads a listing's order and page from the address, keeping only what is offered.
 *
 * @param url - The request URL.
 * @param sorts - The orders offered.
 * @returns The order (or none) and the page.
 */
function readListingQuery(
  url: URL,
  sorts: readonly string[],
): { readonly sort: string | undefined; readonly page: number } {
  const sort = url.searchParams.get('sort') ?? undefined;
  const page = Number(url.searchParams.get('page') ?? '1');
  return {
    sort: sort !== undefined && sorts.includes(sort) ? sort : undefined,
    page: Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  };
}

/**
 * Builds what a listing template shows: its products with addresses, the order and its
 * choices, how far the shopper is, and the next page's address.
 *
 * @param links - The page's links.
 * @param url - The request URL (its path and query are kept for the next page).
 * @param products - The page of products.
 * @param sort - The order shown as chosen.
 * @param sortOptions - The orders offered.
 * @param query - The search, for search pages.
 * @returns The `listing` object.
 */
function describeListing(
  links: PageLinks,
  url: URL,
  products: StorefrontProductPage,
  sort: string,
  sortOptions: readonly string[],
  query?: string,
) {
  const shown = Math.min(
    (products.page - 1) * products.pageSize + products.items.length,
    products.total,
  );
  let nextUrl: string | null = null;
  if (products.page < products.pageCount) {
    const next = new URL(url);
    next.searchParams.set('page', String(products.page + 1));
    nextUrl = `${next.pathname}${next.search}`;
  }
  return {
    products: { ...products, items: products.items.map((card) => addProductUrl(links, card)) },
    sort,
    sort_options: sortOptions,
    shown,
    // Tens of percent, for the bar's width class (no inline style under the page's policy).
    progress: products.total === 0 ? 0 : Math.round((shown / products.total) * 10) * 10,
    next_url: nextUrl,
    query: query ?? '',
    // What the order's form keeps: the search and the filters (P3-05b).
    kept_params: [...url.searchParams]
      .filter(([key]) => key === 'q' || key.startsWith('filter.'))
      .map(([name, value]) => ({ name, value })),
  };
}

/**
 * Describes a variant's price for the page and the `variant-picker` island: the amounts
 * formatted in the page's language, and the saving as a sentence (P3-05a).
 *
 * @param price - The variant's price.
 * @param locale - The page's language.
 * @param translate - The theme's texts in that language.
 * @returns The price, the compare-at price and the saving ('' when there is none).
 */
function formatVariantPrice(
  price: StorefrontPrice,
  locale: SupportedLocale,
  translate: (key: string, values?: Readonly<Record<string, string | number>>) => string,
): { readonly price: string; readonly compareAt: string; readonly save: string } {
  const format = (amountMinor: number) =>
    formatMinorAmount(locale, amountMinor, price.amount.currency);
  const compareAt = price.compareAt?.amountMinor ?? 0;
  const saving =
    compareAt > price.amount.amountMinor
      ? Math.floor(((compareAt - price.amount.amountMinor) * 100) / compareAt)
      : 0;
  return {
    price: format(price.amount.amountMinor),
    compareAt: saving > 0 ? format(compareAt) : '',
    save: saving > 0 ? translate('product.save', { percent: saving }) : '',
  };
}

/**
 * Describes the product page's choice (P3-05a): the variant the address names (or the first
 * that can be bought), each option's values with which is chosen and which can be bought,
 * and every variant for the `variant-picker` island (in a `data-*` attribute, ADR-0021).
 *
 * @param product - The product.
 * @param query - The page's query (`variant`, `option0`…).
 * @param locale - The page's language.
 * @param translate - The theme's texts in that language.
 * @returns `selected_variant`, `option_choices` and `variants_json` for the template.
 * @see chooseInitialVariant - the variant opened.
 * @see describeOptionChoices - the values crossed out.
 */
function describeProductChoice(
  product: StorefrontProduct,
  query: URLSearchParams,
  locale: SupportedLocale,
  translate: (key: string, values?: Readonly<Record<string, string | number>>) => string,
) {
  const variant = chooseInitialVariant(product.variants, product.options.length, query);
  const choices = describeOptionChoices(
    product.options,
    product.variants,
    variant?.optionValues ?? [],
  );
  return {
    selected_variant: variant
      ? { ...variant, ...formatVariantPrice(variant.price, locale, translate) }
      : null,
    option_choices: product.options.map((option, index) => ({
      name: option.name,
      field: `option${String(index)}`,
      values: choices[index] ?? [],
      selected_label: choices[index]?.find((choice) => choice.selected)?.label ?? '',
    })),
    variants_json: JSON.stringify(
      product.variants.map(({ id, optionValues, available, price }) => ({
        id,
        optionValues,
        available,
        ...formatVariantPrice(price, locale, translate),
      })),
    ),
  };
}

/**
 * Reads the home page's featured products: the collection the theme's settings name
 * (P3-04b) in its own order, else, when none is set, it is not public or it is empty, the
 * newest products.
 *
 * @param api - The platform API client.
 * @param store - The public store with its theme settings.
 * @param choice - The page's language and market.
 * @returns The products, and the collection they came from (null for the newest).
 */
async function readFeaturedProducts(
  api: PlatformApiClient,
  store: PlatformStore,
  choice: ShopperChoice,
): Promise<{
  readonly products: readonly StorefrontProductCard[];
  readonly collection: StorefrontCollection | null;
}> {
  const handle = store.theme.settings.featured.collection;
  if (handle) {
    const found = await api.findCollection(store.id, handle, {
      ...choice,
      pageSize: FEATURED_COUNT,
    });
    if (found && found.products.items.length > 0) {
      return { products: found.products.items, collection: found.collection };
    }
  }
  const newest = await api.listProducts(store.id, {
    ...choice,
    sort: 'created_desc',
    pageSize: FEATURED_COUNT,
  });
  return { products: newest?.items ?? [], collection: null };
}

/** The cookie banner's data: the trackers, and which categories the store uses. */
interface PageConsent {
  readonly trackers: readonly StorefrontTracker[];
  readonly analytics: boolean;
  readonly marketing: boolean;
}

/**
 * Describes the cookie banner a page shows (P3-06e, ADR-0024): none for a store without
 * trackers, in the merchant's preview (their visits are not counted), or on the password page.
 *
 * @param store - The store.
 * @param page - The page's template.
 * @returns The banner's data, or null.
 */
function describeConsent(store: PlatformStore, page: ThemePageName): PageConsent | null {
  const { trackers } = store.preferences;
  if (trackers.length === 0 || store.theme.preview || page === 'password') return null;
  return {
    trackers,
    analytics: trackers.some((tracker) => tracker.category === 'analytics'),
    marketing: trackers.some((tracker) => tracker.category === 'marketing'),
  };
}

/** What else a page needs: a preview token, and how a password attempt went (P3-06d). */
export interface StorefrontPageOptions {
  /** The theme preview token the request carries (ADR-0022). */
  readonly previewToken?: string | undefined;
  /** A password attempt that failed: a wrong password, or too many tries. */
  readonly passwordError?: 'wrong' | 'limited' | undefined;
  /** Where the password page returns to, when it is shown again after a failed attempt. */
  readonly passwordReturn?: string | undefined;
  /**
   * A shopper's own page's objects, read by the handler: the cart's (`cart`,
   * `cart_estimate`, `cart_notice`, P4-04), the checkout's (`checkout`) or an order's
   * (`order`, `order_notice`, P4-05).
   */
  readonly shopperObjects?: Readonly<Record<string, unknown>> | undefined;
  /** The status of a shopper's page (a refused order shows the checkout again with 422). */
  readonly shopperStatus?: number | undefined;
}

/**
 * Reads a store's page: the page's data and its template. A product, collection or content
 * page that is not public renders the not-found template (status 404).
 *
 * @param api - The platform API client.
 * @param theme - The store's theme.
 * @param store - The public store.
 * @param url - The request URL.
 * @param options - A preview token (a hidden content page shows when the platform accepts it),
 *   and a failed password attempt. A locked store shows its password page (P3-06d).
 * @returns The page.
 * @throws PlatformApiUnavailableError when the platform cannot answer.
 * @see readStorefrontRoute - which page a path asks for.
 * @see renderThemePage - the rendering.
 * @see buildAccentStyle - the theme's button colour (P3-04b).
 */
export async function renderStorefrontPage(
  api: PlatformApiClient,
  theme: Theme,
  store: PlatformStore,
  url: URL,
  options: StorefrontPageOptions = {},
): Promise<StorefrontPage> {
  const { previewToken, passwordError } = options;
  const route = readStorefrontRoute(url.pathname, store);
  const { locale } = route;
  const links: PageLinks = { prefix: buildLocalePrefix(locale, store) };
  const choice = { locale, market: store.market.country };
  const listRelated = () => api.listProducts(store.id, { ...choice, pageSize: RELATED_COUNT + 1 });
  // A locked store reads nothing but itself: its password page (P3-06d), or "back soon".
  const collections = isStoreShut(store)
    ? Promise.resolve(null)
    : api.listCollections(store.id, choice);
  const translateTitle = (key: string, values: Readonly<Record<string, string | number>> = {}) =>
    translateThemeText(theme, locale, key, values);
  const buildRelatedCards = (page: StorefrontProductPage | null, skip?: string) =>
    (page?.items ?? [])
      .filter((card) => card.handle !== skip)
      .slice(0, RELATED_COUNT)
      .map((card) => addProductUrl(links, card));
  const buildNotFoundPage = async (): Promise<PageContent> => ({
    page: '404',
    status: 404,
    title: translateTitle('not_found.title'),
    objects: { related_products: buildRelatedCards(await listRelated()) },
  });

  const readPage = async (): Promise<PageContent> => {
    // Closed by billing (P5-12, 78): "back soon" on every path, for the owner to reopen.
    if (store.closed) {
      return { page: 'closed', status: 503, title: store.name, objects: {} };
    }
    if (store.locked) {
      return {
        page: 'password',
        status: passwordError ? (passwordError === 'limited' ? 429 : 403) : 200,
        title: store.name,
        objects: {
          password_message: store.preferences.passwordMessage,
          password_return: options.passwordReturn ?? `${url.pathname}${url.search}`,
          password_error: passwordError ?? null,
        },
      };
    }
    switch (route.page) {
      case 'index': {
        const featured = await readFeaturedProducts(api, store, choice);
        return {
          page: 'index',
          status: 200,
          // The merchant's listing (P3-06d), or the store's name.
          title: store.preferences.home.title ?? store.name,
          description: store.preferences.home.description,
          objects: {
            featured_products: featured.products.map((card) => addProductUrl(links, card)),
            featured_url: featured.collection
              ? addCollectionUrl(links, featured.collection).url
              : `${links.prefix}/search`,
          },
          structuredData: (_canonical, home) =>
            buildStoreStructuredData({ name: store.name, url: home }),
        };
      }
      case 'collection': {
        const sorts = [FEATURED_SORT, ...SEARCH_SORTS];
        const { sort, page } = readListingQuery(url, sorts);
        // Only the filters the platform accepts (P3-05b); the page's links keep just those.
        const filters = readStorefrontFilters(url, store.market.currency);
        const kept = new URL(url);
        for (const key of [...kept.searchParams.keys()]) {
          if (key.startsWith('filter.')) kept.searchParams.delete(key);
        }
        for (const [key, value] of filters) kept.searchParams.append(key, value);
        const options: ProductListOptions = {
          ...choice,
          page,
          pageSize: LISTING_PAGE_SIZE,
          ...(sort && sort !== FEATURED_SORT ? { sort } : {}),
          filters,
        };
        const found = await api.findCollection(store.id, route.handle ?? '', options);
        if (!found) return buildNotFoundPage();
        return {
          page: 'collection',
          status: 200,
          title: `${found.collection.seo.title} – ${store.name}`,
          description: found.collection.seo.description,
          objects: {
            collection: addCollectionUrl(links, found.collection),
            listing: describeListing(links, kept, found.products, sort ?? FEATURED_SORT, sorts),
            facets: found.facets,
            filter_view: describeCollectionFilters(
              kept,
              found.facets,
              sort && sort !== FEATURED_SORT ? sort : '',
              translateTitle,
            ),
          },
          structuredData: (canonical, home) => [
            buildBreadcrumbData([
              { name: store.name, url: home },
              { name: found.collection.title, url: canonical },
            ]),
          ],
        };
      }
      case 'product': {
        const [product, related] = await Promise.all([
          api.findProduct(store.id, route.handle ?? '', choice),
          listRelated(),
        ]);
        if (!product) return buildNotFoundPage();
        return {
          page: 'product',
          status: 200,
          title: `${product.seo.title} – ${store.name}`,
          description: product.seo.description,
          objects: {
            product: addProductUrl(links, product),
            ...describeProductChoice(product, url.searchParams, locale, translateTitle),
            related_products: buildRelatedCards(related, product.handle),
          },
          structuredData: (canonical, home) => [
            buildProductStructuredData(product, canonical),
            buildBreadcrumbData([
              { name: store.name, url: home },
              { name: product.title, url: canonical },
            ]),
          ],
        };
      }
      case 'page': {
        const found = await api.findContentPage(store.id, route.handle ?? '', {
          ...choice,
          ...(previewToken ? { preview: previewToken } : {}),
        });
        if (!found) return buildNotFoundPage();
        return {
          page: 'page',
          status: 200,
          title: `${found.page.seo.title} – ${store.name}`,
          description: found.page.seo.description,
          objects: { page: found.page },
        };
      }
      case 'cart': {
        // The cart's page (P4-04), read by the handler; its form paths are not pages.
        if (route.cartAction || !options.shopperObjects) return buildNotFoundPage();
        return {
          page: 'cart',
          status: 200,
          noindex: true,
          title: translateTitle('cart.title'),
          objects: options.shopperObjects,
        };
      }
      // The checkout and an order's page (P4-05), read by the handler; never indexed.
      case 'checkout':
      case 'order': {
        const objects = options.shopperObjects;
        if (route.orderAction || !objects || !(route.page in objects)) return buildNotFoundPage();
        return {
          page: route.page,
          status: options.shopperStatus ?? 200,
          noindex: true,
          title: translateTitle(`${route.page}.title`),
          objects,
        };
      }
      // The shopper's account (P4-08c), read by the handler; its form paths are not pages.
      case 'account': {
        const objects = options.shopperObjects;
        if (!objects || !('account' in objects)) return buildNotFoundPage();
        const view = route.accountView ?? 'overview';
        return {
          page: 'account',
          status: options.shopperStatus ?? 200,
          noindex: true,
          title: translateTitle(`account.title.${view === 'order' ? 'orders' : view}`),
          objects,
        };
      }
      case 'search': {
        const query = (url.searchParams.get('q') ?? '').trim().slice(0, MAX_QUERY_LENGTH);
        // Words have a relevance, the most relevant first; no words, the newest first.
        const sorts = query ? [RELEVANCE_SORT, ...SEARCH_SORTS] : [...SEARCH_SORTS];
        const { sort, page } = readListingQuery(url, sorts);
        const chosenSort = sort && sort !== RELEVANCE_SORT ? sort : undefined;
        const products = await api.listProducts(store.id, {
          ...choice,
          ...(query ? { q: query } : {}),
          ...(chosenSort || !query ? { sort: chosenSort ?? 'created_desc' } : {}),
          page,
          pageSize: LISTING_PAGE_SIZE,
        });
        return {
          page: 'search',
          status: 200,
          noindex: true,
          title: query
            ? translateTitle('search.title', { query })
            : translateTitle('search.title_empty'),
          objects: {
            listing: describeListing(
              links,
              url,
              products ?? {
                items: [],
                total: 0,
                page: 1,
                pageSize: LISTING_PAGE_SIZE,
                pageCount: 0,
              },
              sort ?? (query ? RELEVANCE_SORT : 'created_desc'),
              sorts,
              query,
            ),
          },
        };
      }
      // Suggestions are JSON, answered by the handler before any page; never a page here.
      case 'suggest':
      case 'password':
      case 'closed':
      case '404':
        return buildNotFoundPage();
    }
  };

  const [content, navigation] = await Promise.all([readPage(), collections]);
  const navCollections = (navigation ?? []).map((collection) =>
    addCollectionUrl(links, collection),
  );
  const siteNavigation = buildNavigation(
    store,
    links.prefix,
    navCollections,
    translateTitle('footer.shop'),
  );
  const accentStyle = buildAccentStyle(store.theme.settings.accent);
  // What search engines read (P3-09): only a public page of the published theme is indexed.
  const indexed =
    content.status === 200 &&
    content.noindex !== true &&
    !store.theme.preview &&
    !isStoreShut(store);
  const seoLinks = buildPageLinks(url, route.path, locale, store);
  const homeUrl = buildPageLinks(new URL('/', url), '/', locale, store).canonical;
  const structuredData = indexed
    ? (content.structuredData?.(seoLinks.canonical, homeUrl) ?? [])
    : [];
  const consent = describeConsent(store, content.page);
  const html = await renderThemePage(
    theme,
    content.page,
    {
      shop: { name: store.name, locales: store.locales, market: store.market },
      request: {
        locale,
        dir: getTextDirection(locale),
        path: route.path,
        year: new Date().getUTCFullYear(),
      },
      routes: {
        root: links.prefix || '/',
        search: `${links.prefix}/search`,
        // The cart and the paths its forms post to (P4-04).
        cart: `${links.prefix}/cart`,
        cart_add: `${links.prefix}/cart/add`,
        cart_change: `${links.prefix}/cart/change`,
        cart_note: `${links.prefix}/cart/note`,
        // The checkout (P4-05), and the shopper's account (P4-08c).
        checkout: `${links.prefix}/checkout`,
        account: `${links.prefix}/account`,
        account_login: `${links.prefix}/account/login`,
        languages: store.locales.map((language) => ({
          locale: language,
          // Each language named in itself: "العربية", "English".
          name: formatLanguageName(language, language),
          url: `${buildLocalePrefix(language, store)}${route.path === '/' && language !== store.defaultLocale ? '' : route.path}${url.search}`,
          current: language === locale,
        })),
        // Each market named in the page's language, with its currency (P3-05a).
        markets: store.markets.map((market) => ({
          country: market.country,
          currency: market.currency,
          name: formatRegionName(locale, market.country),
          url: buildMarketChoiceUrl(market.country, `${url.pathname}${url.search}`),
          current: market.country === store.market.country,
        })),
      },
      nav_collections: navCollections,
      // The header's and footer's menus (P3-06c), or the collections without them.
      nav_links: siteNavigation.navLinks,
      footer_columns: siteNavigation.footerColumns,
      theme_settings: store.theme.settings,
      // The draft, shown in the editor's frame (ADR-0022).
      theme_preview: store.theme.preview,
      page_title: content.title,
      page_description: content.description ?? null,
      // How shared links read: the store's image on every page (P3-06d).
      share_image: store.preferences.shareImage,
      // The cookie banner and its trackers (P3-06e), when the store has any.
      consent,
      noindex: !indexed,
      canonical_url: indexed ? seoLinks.canonical : null,
      alternate_links: indexed && store.locales.length > 1 ? seoLinks.alternates : [],
      // JSON written for a script element: nothing in it can close the element (P3-09).
      structured_data: structuredData.map((item) => encodeStructuredData(item)),
      ...content.objects,
    },
    accentStyle,
    // The password and "back soon" pages and the checkout (30) stand alone, without the
    // store's header.
    content.page !== 'password' && content.page !== 'closed' && content.page !== 'checkout',
  );
  return {
    status: content.status,
    locale,
    html,
    styleHashes: await readPageStyleHashes(theme, accentStyle),
    trackers: consent?.trackers.map((tracker) => tracker.provider) ?? [],
  };
}

/**
 * Lists the fingerprints of a page's inline stylesheets: the theme's, and the merchant's
 * colour when set.
 *
 * @param theme - The theme.
 * @param accentStyle - The merchant's colour stylesheet, if any.
 * @returns The fingerprints.
 */
async function readPageStyleHashes(theme: Theme, accentStyle: string | null): Promise<string[]> {
  return Promise.all([
    readThemeStyleHash(theme),
    ...(accentStyle ? [hashInlineStyle(accentStyle)] : []),
  ]);
}
