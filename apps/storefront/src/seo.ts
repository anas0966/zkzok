/**
 * What search engines read in a store's pages (P3-09): the canonical address and each
 * language's address (hreflang), and the structured data (JSON-LD) of products, collections
 * and the store. Built here as data; the layout writes the tags.
 * @module storefront
 */
import type { StorefrontProduct } from '@zkzok/core/online-store';
import { formatMinorUnits } from '@zkzok/core/stores/money';
import type { SupportedLocale } from '@zkzok/i18n/locales';
import { buildLocalePrefix, type StoreLanguages } from './routes.ts';

/** A page's addresses for search engines. */
export interface SearchEngineLinks {
  /** The one address of the page's content. */
  readonly canonical: string;
  /** The page in each store language, and `x-default` (the store's language). */
  readonly alternates: readonly { readonly hreflang: string; readonly href: string }[];
}

/**
 * Builds a page's canonical address and its other languages' addresses, on the request's
 * host (the store's primary one: other hosts are redirected before any page). The query is
 * dropped, but for a list's page after the first: filters and orders show the same content.
 *
 * @param url - The page's address.
 * @param path - The path without its language prefix (`StorefrontRoute.path`).
 * @param locale - The page's language.
 * @param store - The store's languages.
 * @returns The addresses.
 */
export function buildPageLinks(
  url: URL,
  path: string,
  locale: SupportedLocale,
  store: StoreLanguages,
): SearchEngineLinks {
  const page = Number(url.searchParams.get('page') ?? '1');
  const query = Number.isInteger(page) && page > 1 ? `?page=${String(page)}` : '';
  const buildHref = (language: SupportedLocale) => {
    const prefix = buildLocalePrefix(language, store);
    const tail = path === '/' && prefix !== '' ? '' : path;
    return `${url.origin}${prefix}${tail}${query}`;
  };
  return {
    canonical: buildHref(locale),
    alternates: [
      ...store.locales.map((language) => ({ hreflang: language, href: buildHref(language) })),
      { hreflang: 'x-default', href: buildHref(store.defaultLocale) },
    ],
  };
}

/**
 * Writes structured data for a `<script type="application/ld+json">`: JSON whose `<`, `>`
 * and `&` and line separators are escaped, so nothing in it can end the element.
 *
 * @param value - The structured data.
 * @returns The element's text.
 */
export function encodeStructuredData(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

/**
 * Reads a description's text without its markup, for search results.
 *
 * @param html - The sanitized description (ADR-0016).
 * @returns Its text, on one line.
 */
function readPlainText(html: string): string {
  return html
    .replace(/<[^>]*>/gu, ' ')
    .replace(/&nbsp;/gu, ' ')
    .replace(/&amp;/gu, '&')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'")
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Builds a product's structured data (schema.org `Product`): its name, description, images,
 * brand, and an `Offer` per variant with its price, currency, availability and address.
 *
 * @param product - The product.
 * @param pageUrl - The product page's canonical address.
 * @returns The data.
 */
export function buildProductStructuredData(product: StorefrontProduct, pageUrl: string): unknown {
  const description = product.seo.description ?? readPlainText(product.descriptionHtml);
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.title,
    url: pageUrl,
    ...(description ? { description } : {}),
    ...(product.images.length > 0 ? { image: product.images.map((image) => image.src) } : {}),
    ...(product.vendor ? { brand: { '@type': 'Brand', name: product.vendor } } : {}),
    offers: product.variants.map((variant) => ({
      '@type': 'Offer',
      ...(variant.sku ? { sku: variant.sku } : {}),
      ...(product.variants.length > 1 ? { name: variant.title } : {}),
      price: formatMinorUnits(variant.price.amount.amountMinor, variant.price.amount.currency),
      priceCurrency: variant.price.amount.currency,
      availability: variant.available
        ? 'https://schema.org/InStock'
        : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition',
      url: pageUrl,
    })),
  };
}

/**
 * Builds a page's breadcrumbs (schema.org `BreadcrumbList`): the home page, then the page.
 *
 * @param items - Each step's name and address, from the home page.
 * @returns The data.
 */
export function buildBreadcrumbData(
  items: readonly { readonly name: string; readonly url: string }[],
): unknown {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/**
 * Builds the home page's structured data: the store as a website its search can be reached
 * from, and as an organization.
 *
 * @param store - The store's name and home address (in the page's language).
 * @param store.name - The store's name.
 * @param store.url - Its home page.
 * @returns The data.
 */
export function buildStoreStructuredData(store: {
  readonly name: string;
  readonly url: string;
}): readonly unknown[] {
  const home = store.url.endsWith('/') ? store.url : `${store.url}/`;
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: store.name,
      url: home,
      potentialAction: {
        '@type': 'SearchAction',
        target: `${home}search?q={search_term_string}`,
        'query-input': 'required name=search_term_string',
      },
    },
    { '@context': 'https://schema.org', '@type': 'Organization', name: store.name, url: home },
  ];
}
