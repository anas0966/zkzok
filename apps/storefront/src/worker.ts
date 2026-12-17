/**
 * The storefront Worker's entry (P3-02, ADR-0020).
 * @module storefront
 */
import { handleStorefrontRequest, type StorefrontEnv } from './handler.ts';

/** The Worker: every request goes to `handleStorefrontRequest`. */
export default {
  /**
   * Answers a request.
   *
   * @param request - The request.
   * @param env - The bindings.
   * @returns The response.
   */
  fetch: (request: Request, env: StorefrontEnv): Promise<Response> =>
    handleStorefrontRequest(request, env),
};
