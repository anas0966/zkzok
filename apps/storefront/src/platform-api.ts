/**
 * The Worker's client of the platform's internal storefront routes (P3-03): reads a store's
 * published data with the shared token. A store or item that is not public reads as null;
 * an unreachable or failing API throws, so the page can say "try again" instead of "not found".
 * @module storefront
 */
import { isSupportedLocale, type SupportedLocale } from '@zkzok/i18n/locales';

/** Where the API is and the token it expects (`wrangler.jsonc` vars and secrets). */
export interface PlatformApiEnv {
  /** The API's origin, e.g. `http://127.0.0.1:3000`. */
  readonly API_ORIGIN?: string;
  /** The shared token (`STOREFRONT_API_TOKEN`). */
  readonly STOREFRONT_API_TOKEN?: string;
}

/** The store as the pages need it. */
export interface PlatformStore {
  readonly id: string;
  readonly name: string;
  /** The language its pages open in. */
  readonly locale: SupportedLocale;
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

/** The client: one read per page kind (more come with the theme, P3-04). */
export interface PlatformApiClient {
  /**
   * Reads the public store.
   *
   * @param storeId - The store (from the host table).
   * @returns The store, or null when it is not public.
   */
  readStore(storeId: string): Promise<PlatformStore | null>;
}

/** Longest wait for the API before the page answers "unavailable". */
const API_TIMEOUT_MS = 5_000;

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
  /**
   * Gets JSON from a path of the internal routes.
   *
   * @param path - Under `/storefront/v1`.
   * @returns The parsed body, or null for 404.
   */
  const getJson = async (path: string): Promise<unknown> => {
    if (!env.API_ORIGIN || !env.STOREFRONT_API_TOKEN) {
      throw new PlatformApiUnavailableError('not configured');
    }
    let response: Response;
    try {
      response = await fetcher(`${env.API_ORIGIN.replace(/\/+$/u, '')}/storefront/v1${path}`, {
        headers: {
          Authorization: `Bearer ${env.STOREFRONT_API_TOKEN}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      });
    } catch (cause) {
      throw new PlatformApiUnavailableError(cause instanceof Error ? cause.name : 'fetch failed');
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new PlatformApiUnavailableError(`status ${String(response.status)}`);
    return response.json();
  };
  return {
    async readStore(storeId) {
      const body = await getJson(`/stores/${encodeURIComponent(storeId)}`);
      if (typeof body !== 'object' || body === null) return null;
      const { id, name, locale } = body as Record<string, unknown>;
      if (typeof id !== 'string' || typeof name !== 'string' || typeof locale !== 'string') {
        throw new PlatformApiUnavailableError('unexpected store');
      }
      return { id, name, locale: isSupportedLocale(locale) ? locale : 'ar' };
    },
  };
}
