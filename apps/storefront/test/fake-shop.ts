// A fake shop for the Worker's cart and checkout tests (P4-04, P4-05): its host, its
// environment, and requests to it from the store's own pages.
import { handleStorefrontRequest } from '../src/handler.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';
import { TOKEN, type createFakePlatformApi } from './fake-platform-api.ts';

/** The shop's origin. */
export const SHOP = 'https://shop.example';

/** The Worker's environment for the shop. */
export const SHOP_ENV = {
  STORE_HOSTS: createFakeHostTable({
    'shop.example': { storeId: STORE_ID, primaryHost: 'shop.example', defaultLocale: 'ar' },
  }),
  IMAGE_ORIGINS: 'https://images.example',
  API_ORIGIN: 'https://api.test/',
  STOREFRONT_API_TOKEN: TOKEN,
};

/**
 * Creates the shop's requests against a fake platform.
 *
 * @param api - The fake platform.
 * @returns `send` (any request) and `postForm` (a form from the store's own page).
 */
export function createFakeShopClient(api: ReturnType<typeof createFakePlatformApi>): {
  send: (path: string, init?: RequestInit) => Promise<Response>;
  postForm: (
    path: string,
    fields: Record<string, string>,
    headers?: Record<string, string>,
  ) => Promise<Response>;
} {
  /**
   * Sends a request to the Worker.
   *
   * @param path - The path on the store.
   * @param init - The request.
   * @returns The response.
   */
  const send = (path: string, init: RequestInit = {}): Promise<Response> =>
    handleStorefrontRequest(new Request(`${SHOP}${path}`, init), SHOP_ENV, api.fetch);
  /**
   * Posts a form from the store's own page.
   *
   * @param path - The form's action.
   * @param fields - Its fields.
   * @param headers - More headers (the cookie, the island's view).
   * @returns The response.
   */
  const postForm = (
    path: string,
    fields: Record<string, string>,
    headers: Record<string, string> = {},
  ): Promise<Response> =>
    send(path, {
      method: 'POST',
      body: new URLSearchParams(fields),
      headers: { Origin: SHOP, 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    });
  return { send, postForm };
}
