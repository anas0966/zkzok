/**
 * The reply of a simulator's page served by the API in development and tests (the identity
 * check and the billing gateway): the provider's page a real integration would open.
 */
import type { FastifyReply } from 'fastify';

/**
 * The page's own policy: helmet's default asks to upgrade insecure requests, which WebKit
 * applies to `http://localhost` too, so the page's form never reached the API there (P5-16).
 * Nothing else is loosened: no scripts, no framing, forms to this origin only.
 */
const SIMULATOR_PAGE_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

/**
 * Types a reply as a simulator's HTML page, under the page's own content policy.
 *
 * @param reply - The reply.
 * @returns The reply, typed as HTML with its policy.
 * @see registerIdentityCheckRoutes - the identity check's page.
 * @see registerBillingSimulatorRoutes - the billing gateway's page.
 */
export function buildSimulatorPageReply(reply: FastifyReply): FastifyReply {
  return reply
    .header('content-security-policy', SIMULATOR_PAGE_POLICY)
    .type('text/html; charset=utf-8');
}
