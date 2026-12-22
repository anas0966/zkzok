/**
 * The Worker's client of the platform's internal storefront routes (P3-03): reads a store's
 * published data with the shared token. A store or item that is not public reads as null;
 * an unreachable or failing API throws, so the page can say "try again" instead of "not found".
 * @module storefront
 */
import type {
  SitemapKind,
  StorefrontCollection,
  StorefrontContentPage,
  StorefrontProduct,
  StorefrontProductPage,
  StorefrontFacets,
  StorefrontStore,
} from '@zkzok/core/online-store';
import { isSupportedLocale, type SupportedLocale } from '@zkzok/i18n/locales';

/** Where the API is and the token it expects (`wrangler.jsonc` vars and secrets). */
export interface PlatformApiEnv {
  /** The API's origin, e.g. `http://127.0.0.1:3000`. */
  readonly API_ORIGIN?: string;
  /** The shared token (`STOREFRONT_API_TOKEN`). */
  readonly STOREFRONT_API_TOKEN?: string;
}

/** A collection page as the API answers it (P3-05b adds the filters' counts). */
interface PlatformCollectionPage {
  readonly collection: StorefrontCollection;
  readonly products: StorefrontProductPage;
  readonly facets: StorefrontFacets;
}

/** A content page as the API answers it (P3-06b): the page, and whether it is a preview. */
interface PlatformContentPage {
  readonly page: StorefrontContentPage;
  readonly preview: boolean;
}

/** A sitemap file's addresses as the API answers them (P3-09). */
export interface PlatformSitemap {
  readonly entries: readonly { readonly path: string; readonly updatedAt: string | null }[];
  /** How many files of products the store's sitemap has. */
  readonly productPages: number;
}

/** The store as the pages need it (the API's `StorefrontStore`). */
export type PlatformStore = StorefrontStore;

/** The language and market a page is read in. */
export interface ShopperChoice {
  readonly locale?: SupportedLocale;
  /** A market country the shopper chose (from the `market` cookie), if any. */
  readonly market?: string;
  /** A theme preview token, passed on for the platform to check (ADR-0022). */
  readonly preview?: string;
  /** A password-protected store's access token (P3-06d), passed on for the platform to check. */
  readonly access?: string;
}

/** A password attempt's answer (P3-06d): the access token, or why not. */
export type AccessAnswer = { readonly token: string } | 'wrong' | 'limited';

/** A product list's search, order and page. */
export interface ProductListOptions extends ShopperChoice {
  readonly q?: string;
  readonly sort?: string;
  readonly page?: number;
  readonly pageSize?: number;
  /** The shopper's `filter.*` parameters, as pairs (a value may repeat), P3-05b. */
  readonly filters?: readonly (readonly [string, string])[];
}

/** The API could not answer (down, misconfigured, or failing). */
export class PlatformApiUnavailableError extends Error {
  /**
   * Records why.
   *
   * @param reason - What went wrong, for the log.
   */
  constructor(reason: string) {
    super(`The platform API is unavailable: ${reason}`);
    this.name = 'PlatformApiUnavailableError';
  }
}

/** The client: the store and the reads its pages need. */
export interface PlatformApiClient {
  /**
   * Reads the public store, in a market.
   *
   * @param storeId - The store (from the host table).
   * @param choice - The market asked for, and the language its theme's texts are read in.
   * @returns The store, or null when it is not public.
   */
  readStore(storeId: string, choice?: ShopperChoice): Promise<PlatformStore | null>;
  /**
   * Lists published products as cards.
   *
   * @param storeId - The store.
   * @param options - Language, market, search, order, page.
   * @returns The page, or null when the store is not public.
   */
  listProducts(storeId: string, options: ProductListOptions): Promise<StorefrontProductPage | null>;
  /**
   * Reads a product page.
   *
   * @param storeId - The store.
   * @param handle - The product's handle.
   * @param choice - Language and market.
   * @returns The product, or null when it is not on sale.
   */
  findProduct(
    storeId: string,
    handle: string,
    choice: ShopperChoice,
  ): Promise<StorefrontProduct | null>;
  /**
   * Lists the visible collections.
   *
   * @param storeId - The store.
   * @param choice - Language and market.
   * @returns The collections, or null when the store is not public.
   */
  listCollections(storeId: string, choice: ShopperChoice): Promise<StorefrontCollection[] | null>;
  /**
   * Reads a collection page.
   *
   * @param storeId - The store.
   * @param handle - The collection's handle.
   * @param options - Language, market, order, page and filters.
   * @returns The collection, its products and the filters' counts, or null when it is not
   *   visible.
   */
  findCollection(
    storeId: string,
    handle: string,
    options: ProductListOptions,
  ): Promise<PlatformCollectionPage | null>;
  /**
   * Reads a content page (P3-06b).
   *
   * @param storeId - The store.
   * @param handle - The page's handle.
   * @param choice - Language, market and a preview token (a hidden page shows in a preview).
   * @returns The page and whether it is a preview, or null when the shopper may not see it.
   */
  findContentPage(
    storeId: string,
    handle: string,
    choice: ShopperChoice,
  ): Promise<PlatformContentPage | null>;
  /**
   * Finds where a path no page answers redirects (P3-06d); the platform counts the visit.
   *
   * @param storeId - The store.
   * @param path - The path asked.
   * @returns Where to send the shopper, or null.
   */
  resolveRedirect(storeId: string, path: string): Promise<{ location: string } | null>;
  /**
   * Tries a protected store's password (P3-06d).
   *
   * @param storeId - The store.
   * @param password - The password typed.
   * @param client - The visitor's address, for the platform's limit on tries.
   * @returns The access token, or why not: a wrong password, or too many tries.
   */
  requestAccess(storeId: string, password: string, client: string | null): Promise<AccessAnswer>;
  /**
   * Lists one file of the store's sitemap (P3-09).
   *
   * @param storeId - The store.
   * @param kind - Its pages, collections or products.
   * @param page - Which file of products, from 1.
   * @returns The addresses, or null when the store is not public or behind its password.
   */
  listSitemapEntries(
    storeId: string,
    kind: SitemapKind,
    page: number,
  ): Promise<PlatformSitemap | null>;
}

/**
 * Builds a query string from the options that are set.
 *
 * @param options - The values; a list of pairs adds each pair (repeated filters).
 * @returns `?a=1&b=2`, or `''`.
 */
function buildQueryString(
  options: Readonly<
    Record<string, string | number | readonly (readonly [string, string])[] | undefined>
  >,
): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(options)) {
    if (Array.isArray(value)) {
      // Pairs (the shopper's filters) are sent as they came, each a parameter of its own.
      for (const [key, entry] of value as readonly (readonly [string, string])[]) {
        query.append(key, entry);
      }
    } else if (value !== undefined && value !== '') {
      query.set(name, String(value));
    }
  }
  const text = query.toString();
  return text ? `?${text}` : '';
}

/**
 * Checks that a body is a JSON object (or array), as every route answers.
 *
 * @param body - The parsed body, or null for 404.
 * @returns The body, or null.
 * @throws PlatformApiUnavailableError for anything else.
 */
function readJsonAnswer(body: unknown): object | null {
  if (body === null) return null;
  if (typeof body !== 'object') throw new PlatformApiUnavailableError('unexpected answer');
  return body;
}

/** Longest wait for the API before the page answers "unavailable". */
const API_TIMEOUT_MS = 5_000;

/**
 * Sends a request to the platform's internal routes, with the shared token: a GET, or a
 * write with a JSON body and extra headers (the cart's token, the shopper's address).
 *
 * @param env - Where the API is and its token.
 * @param fetcher - The fetch to use.
 * @param path - The full path, e.g. `/storefront/v1/stores/…` or `/checkout/v1/stores/…`.
 * @param init - The method, the body to send as JSON, and extra headers.
 * @param init.method - The method; GET when absent.
 * @param init.body - The body, sent as JSON.
 * @param init.headers - Extra headers.
 * @returns The response.
 * @throws PlatformApiUnavailableError when the API is not configured or cannot answer.
 * @see createPlatformApiClient - the storefront's reads.
 */
export async function sendInternalRequest(
  env: PlatformApiEnv,
  fetcher: typeof fetch,
  path: string,
  init: {
    readonly method?: string;
    readonly body?: unknown;
    readonly headers?: Readonly<Record<string, string>>;
  } = {},
): Promise<Response> {
  if (!env.API_ORIGIN || !env.STOREFRONT_API_TOKEN) {
    throw new PlatformApiUnavailableError('not configured');
  }
  try {
    return await fetcher(`${env.API_ORIGIN.replace(/\/+$/u, '')}${path}`, {
      ...(init.method ? { method: init.method } : {}),
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      headers: {
        Authorization: `Bearer ${env.STOREFRONT_API_TOKEN}`,
        Accept: 'application/json',
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...init.headers,
      },
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
  } catch (cause) {
    throw new PlatformApiUnavailableError(cause instanceof Error ? cause.name : 'fetch failed');
  }
}

/**
 * Creates the client.
 *
 * @param env - The API's origin and token.
 * @param fetcher - The fetch to use (the runtime's; tests pass a fake).
 * @returns The client.
 * @throws PlatformApiUnavailableError from its reads when the API is not configured or fails.
 */
export function createPlatformApiClient(
  env: PlatformApiEnv,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): PlatformApiClient {
  const sendRequest = (path: string, body?: unknown): Promise<Response> =>
    sendInternalRequest(env, fetcher, `/storefront/v1${path}`, {
      ...(body === undefined ? {} : { method: 'POST', body }),
    });
  const getJson = async (path: string, body?: unknown): Promise<unknown> => {
    const response = await sendRequest(path, body);
    if (response.status === 404) return null;
    if (!response.ok) throw new PlatformApiUnavailableError(`status ${String(response.status)}`);
    return response.json();
  };
  const buildStorePath = (storeId: string) => `/stores/${encodeURIComponent(storeId)}`;
  return {
    async readStore(storeId, choice = {}) {
      const store = readJsonAnswer(
        await getJson(
          `${buildStorePath(storeId)}${buildQueryString({ locale: choice.locale, market: choice.market, preview: choice.preview, access: choice.access })}`,
        ),
      ) as PlatformStore | null;
      if (store && (typeof store.name !== 'string' || !isSupportedLocale(store.locale))) {
        throw new PlatformApiUnavailableError('unexpected store');
      }
      return store;
    },
    async listProducts(storeId, options) {
      return readJsonAnswer(
        await getJson(`${buildStorePath(storeId)}/products${buildQueryString({ ...options })}`),
      ) as StorefrontProductPage | null;
    },
    async findProduct(storeId, handle, choice) {
      return readJsonAnswer(
        await getJson(
          `${buildStorePath(storeId)}/products/${encodeURIComponent(handle)}${buildQueryString({ ...choice })}`,
        ),
      ) as StorefrontProduct | null;
    },
    async listCollections(storeId, choice) {
      return readJsonAnswer(
        await getJson(`${buildStorePath(storeId)}/collections${buildQueryString({ ...choice })}`),
      ) as StorefrontCollection[] | null;
    },
    async findCollection(storeId, handle, options) {
      return readJsonAnswer(
        await getJson(
          `${buildStorePath(storeId)}/collections/${encodeURIComponent(handle)}${buildQueryString({ ...options })}`,
        ),
      ) as PlatformCollectionPage | null;
    },
    async resolveRedirect(storeId, path) {
      return readJsonAnswer(
        await getJson(`${buildStorePath(storeId)}/redirects/resolve`, { path }),
      ) as { location: string } | null;
    },
    async requestAccess(storeId, password, client) {
      const response = await sendRequest(`${buildStorePath(storeId)}/access`, {
        password,
        ...(client ? { client } : {}),
      });
      if (response.status === 403) return 'wrong';
      if (response.status === 429) return 'limited';
      if (!response.ok) throw new PlatformApiUnavailableError(`status ${String(response.status)}`);
      return { token: ((await response.json()) as { token: string }).token };
    },
    async listSitemapEntries(storeId, kind, page) {
      return readJsonAnswer(
        await getJson(`${buildStorePath(storeId)}/sitemap${buildQueryString({ kind, page })}`),
      ) as PlatformSitemap | null;
    },
    async findContentPage(storeId, handle, choice) {
      return readJsonAnswer(
        await getJson(
          `${buildStorePath(storeId)}/pages/${encodeURIComponent(handle)}${buildQueryString({ ...choice })}`,
        ),
      ) as PlatformContentPage | null;
    },
  };
}
