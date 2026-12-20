/**
 * The storefront Worker's entry (P3-02, ADR-0020).
 * @module storefront
 */
import { handleStorefrontRequest, type StorefrontEnv } from './handler.ts';

/** The part of a request's context the Worker uses. */
interface RequestContext {
  waitUntil(work: Promise<unknown>): void;
}

/** Cloudflare's edge cache of this data centre (`caches.default`). */
const edgePages = (caches as unknown as { readonly default: Cache }).default;

/** The Worker: every request goes to `handleStorefrontRequest`, with the edge cache (P3-07). */
export default {
  /**
   * Answers a request.
   *
   * @param request - The request.
   * @param env - The bindings.
   * @param ctx - The request's context, to keep a page after answering.
   * @returns The response.
   */
  fetch: (request: Request, env: StorefrontEnv, ctx: RequestContext): Promise<Response> =>
    handleStorefrontRequest(request, env, undefined, {
      pages: edgePages,
      waitUntil: (work) => {
        ctx.waitUntil(work);
      },
    }),
};
