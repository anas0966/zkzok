/**
 * The platform site's public routes (P5-13, ADR-0036): the plans as published, read when the
 * site is built and again by the pricing pages in the browser. Public data only, so any
 * origin may read it, without credentials.
 * @module api
 */
import type { BillingPlan } from '@zkzok/core/billing';
import type { FastifyInstance } from 'fastify';

/** Where the routes live. */
export const SITE_PREFIX = '/site/v1';

/** How long a browser or a cache may keep the plans: five minutes. */
const PLANS_MAX_AGE_SECONDS = 300;

/** What the site's routes need. */
export interface SiteRoutesDependencies {
  /** The plans a store may subscribe to, as published. */
  readonly listPlans: () => Promise<BillingPlan[]>;
}

/**
 * Registers the site's routes: `GET /site/v1/plans` answers `{ plans }`, each with its
 * prices in USD cents, trial days and limits (`null` is unlimited); never a draft.
 *
 * @param app - The server.
 * @param dependencies - The plans' read.
 * @see listBillingPlans - the read behind it.
 */
export function registerSiteRoutes(
  app: FastifyInstance,
  { listPlans }: SiteRoutesDependencies,
): void {
  app.get(`${SITE_PREFIX}/plans`, async (_request, reply) => {
    const plans = await listPlans();
    // Public data: any origin reads it, never with the visitor's cookies (the server's CORS
    // allows credentials for the admin's origins only).
    reply.removeHeader('access-control-allow-credentials');
    void reply
      .header('access-control-allow-origin', '*')
      .header('cache-control', `public, max-age=${String(PLANS_MAX_AGE_SECONDS)}`);
    return {
      plans: plans.map((plan) => ({
        id: plan.id,
        monthlyCents: plan.monthlyCents,
        yearlyCents: plan.yearlyCents,
        trialDays: plan.trialDays,
        staffSeats: plan.staffSeats,
        locations: plan.locations,
      })),
    };
  });
}
