/**
 * A store's robots.txt and sitemaps (P3-09): what search engines may crawl, and every page
 * shoppers can reach, in each of the store's languages. A store behind its password asks
 * crawlers to stay out and lists nothing.
 * @module storefront
 */
import type { SitemapKind } from '@zkzok/core/online-store';
import type { PlatformApiClient, PlatformStore } from './platform-api.ts';
import { buildLocalePrefix, isStoreShut, type StoreLanguages } from './routes.ts';

/** The robots file's path. */
export const ROBOTS_PATH = '/robots.txt';

/** A file for search engines, ready to answer. */
export interface SearchEngineFile {
  readonly status: 200 | 404;
  readonly contentType: string;
  readonly body: string;
}

/** A sitemap file's address: the index, or one file (`products-2`). */
export type SitemapFile =
  { readonly kind: 'index' } | { readonly kind: SitemapKind; readonly page: number };

/** An address of a sitemap as the platform lists it (its path has no language prefix). */
export interface SitemapAddress {
  readonly path: string;
  readonly updatedAt: string | null;
}

/**
 * Reads which sitemap file a path asks for: `/sitemap.xml`, `/sitemaps/pages.xml`,
 * `/sitemaps/collections.xml` or `/sitemaps/products-<n>.xml`.
 *
 * @param pathname - The request path.
 * @returns The file, or null for any other path.
 */
export function readSitemapFile(pathname: string): SitemapFile | null {
  if (pathname === '/sitemap.xml') return { kind: 'index' };
  if (pathname === '/sitemaps/pages.xml') return { kind: 'pages', page: 1 };
  if (pathname === '/sitemaps/collections.xml') return { kind: 'collections', page: 1 };
  const match = /^\/sitemaps\/products-([1-9]\d{0,3})\.xml$/u.exec(pathname);
  return match ? { kind: 'products', page: Number(match[1]) } : null;
}

/**
 * Escapes text for XML.
 *
 * @param text - The text.
 * @returns The text with `&`, `<`, `>`, `"` and `'` escaped.
 */
function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/**
 * Writes the store's robots.txt: crawl everything but the search and the platform's own
 * addresses, with the sitemap's address; or nothing at all for a store behind its password.
 *
 * @param origin - The store's address (its primary host).
 * @param locked - Whether the store asks for its password.
 * @returns The file.
 */
export function renderRobotsTxt(origin: string, locked: boolean): string {
  if (locked) return 'User-agent: *\nDisallow: /\n';
  return [
    'User-agent: *',
    'Disallow: /search',
    'Disallow: /*/search',
    'Disallow: /market',
    'Disallow: /password',
    'Disallow: /_platform/',
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
}

/**
 * Writes the sitemap index: the pages, the collections, and each file of products.
 *
 * @param origin - The store's address.
 * @param productPages - How many files of products there are.
 * @returns The XML.
 */
export function renderSitemapIndex(origin: string, productPages: number): string {
  const files = [
    'pages.xml',
    'collections.xml',
    ...Array.from({ length: productPages }, (_, index) => `products-${String(index + 1)}.xml`),
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...files.map(
      (file) => `  <sitemap><loc>${escapeXml(`${origin}/sitemaps/${file}`)}</loc></sitemap>`,
    ),
    '</sitemapindex>',
    '',
  ].join('\n');
}

/**
 * Writes one sitemap file: each address in each store language, with the others as
 * alternates and its last change when known. Paths are percent-encoded.
 *
 * @param origin - The store's address.
 * @param addresses - The file's addresses.
 * @param store - The store's languages.
 * @returns The XML.
 */
export function renderSitemapFile(
  origin: string,
  addresses: readonly SitemapAddress[],
  store: StoreLanguages,
): string {
  const buildHref = (path: string, locale: StoreLanguages['defaultLocale']) => {
    const prefix = buildLocalePrefix(locale, store);
    // Handles may be Arabic: a sitemap's addresses are percent-encoded, as browsers send them.
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    return `${origin}${prefix}${path === '/' && prefix !== '' ? '' : encoded}`;
  };
  const entries = addresses.flatMap((address) =>
    store.locales.map((locale) =>
      [
        '  <url>',
        `    <loc>${escapeXml(buildHref(address.path, locale))}</loc>`,
        ...(address.updatedAt ? [`    <lastmod>${escapeXml(address.updatedAt)}</lastmod>`] : []),
        ...(store.locales.length > 1
          ? store.locales.map(
              (other) =>
                `    <xhtml:link rel="alternate" hreflang="${other}" href="${escapeXml(buildHref(address.path, other))}"/>`,
            )
          : []),
        '  </url>',
      ].join('\n'),
    ),
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n');
}

/**
 * Reads the file for search engines a path asks for, if any: robots.txt, or a sitemap
 * (empty-handed for a store behind its password, or a file past the last).
 *
 * @param api - The platform API client.
 * @param store - The public store, as read.
 * @param url - The request's address (on the store's primary host).
 * @returns The file, or null when the path is not one of them.
 * @throws PlatformApiUnavailableError when the platform cannot answer.
 * @see renderRobotsTxt - the robots file.
 * @see renderSitemapIndex - the index.
 * @see renderSitemapFile - one file.
 */
export async function readSearchEngineFile(
  api: PlatformApiClient,
  store: PlatformStore,
  url: URL,
): Promise<SearchEngineFile | null> {
  const notFound: SearchEngineFile = {
    status: 404,
    contentType: 'text/plain; charset=utf-8',
    body: 'Not found',
  };
  if (url.pathname === ROBOTS_PATH) {
    return {
      status: 200,
      contentType: 'text/plain; charset=utf-8',
      body: renderRobotsTxt(url.origin, isStoreShut(store)),
    };
  }
  const file = readSitemapFile(url.pathname);
  if (!file) return null;
  if (isStoreShut(store)) return notFound;
  const sitemap = await api.listSitemapEntries(
    store.id,
    file.kind === 'index' ? 'products' : file.kind,
    file.kind === 'index' ? 1 : file.page,
  );
  if (!sitemap) return notFound;
  const xml = 'application/xml; charset=utf-8';
  if (file.kind === 'index') {
    return {
      status: 200,
      contentType: xml,
      body: renderSitemapIndex(url.origin, sitemap.productPages),
    };
  }
  // A file of products past the last has nothing to list.
  if (file.kind === 'products' && file.page > Math.max(sitemap.productPages, 1)) return notFound;
  return {
    status: 200,
    contentType: xml,
    body: renderSitemapFile(url.origin, sitemap.entries, store),
  };
}
