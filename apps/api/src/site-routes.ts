/**
 * The platform site's public routes (P5-13, ADR-0036): the plans as published, read when the
 * site is built and again by the pricing pages in the browser (public data, any origin, no
 * credentials); and the sales forms' posts (206, 196), which answer with a redirect back to
 * the site, so the forms work without JavaScript.
 * @module api
 */
import type { BillingPlan } from '@zkzok/core/billing';
import { parseSalesRequest, type SalesRequest } from '@zkzok/core/platform';
import type { FastifyInstance } from 'fastify';
import { addFormBodyParser } from './form-body.ts';
import type { RateLimitDecision, RateLimitRule } from './rate-limit.ts';

/** Where the routes live. */
export const SITE_PREFIX = '/site/v1';

/** How long a browser or a cache may keep the plans: five minutes. */
const PLANS_MAX_AGE_SECONDS = 300;

/** How many sales requests one address may send: five every ten minutes. */
const SALES_REQUESTS: RateLimitRule = { window: 600, max: 5 };

/** Each form's page on the site, and the thanks page, without the language prefix. */
const SALES_FORM_PATHS = { contact: 'contact/', enterprise: 'enterprise/' } as const;

/** The page a sent request lands on. */
const SALES_THANKS_PATH = 'contact/thanks/';

/** The field the forms hide from people; a value means a robot filled it. */
const SALES_TRAP_FIELD = 'website';

/** What the sales forms' route needs. */
export interface SalesRoutesDependencies {
  /** Keeps a request and emails the sales team. */
  readonly submitSalesRequest: (request: SalesRequest) => Promise<unknown>;
  /** Counts a request against a limit. */
  readonly consumeRateLimit: (key: string, rule: RateLimitRule) => Promise<RateLimitDecision>;
  /** The site's origin, where visitors are sent back to. */
  readonly siteUrl: string;
}

/** What the site's routes need. */
export interface SiteRoutesDependencies {
  /** The plans a store may subscribe to, as published. */
  readonly listPlans: () => Promise<BillingPlan[]>;
  /** The sales forms' route; omitted in tests that only read plans. */
  readonly sales?: SalesRoutesDependencies;
}

/**
 * Builds the site address a sales form's post goes back to: the thanks page, or the form
 * with the reason it was not sent. Only the site's own pages, whatever the post says.
 *
 * @param siteUrl - The site's origin.
 * @param fields - The post's `locale` and `kind`.
 * @param outcome - `sent`, or why it was not: `invalid` or `busy`.
 * @returns The address.
 */
export function buildSalesReturnUrl(
  siteUrl: string,
  fields: Readonly<Record<string, unknown>>,
  outcome: 'sent' | 'invalid' | 'busy',
): string {
  const prefix = fields['locale'] === 'en' ? '/en/' : '/';
  if (outcome === 'sent') return `${siteUrl}${prefix}${SALES_THANKS_PATH}`;
  const form =
    fields['kind'] === 'enterprise' ? SALES_FORM_PATHS.enterprise : SALES_FORM_PATHS.contact;
  return `${siteUrl}${prefix}${form}?error=${outcome}#sales-form`;
}

/**
 * Registers the site's routes: `GET /site/v1/plans` answers `{ plans }`, each with its
 * prices in USD cents, trial days and limits (`null` is unlimited); never a draft.
 * With the sales dependencies, `POST /site/v1/sales-requests` takes a form post, limited per
 * address, and answers 303 to the site (see `buildSalesReturnUrl`); a filled trap field is
 * answered as sent and dropped.
 *
 * @param app - The server.
 * @param dependencies - The plans' read and the sales forms' needs.
 * @see listBillingPlans - the read behind the plans.
 * @see submitSalesRequest - keeps and emails a request.
 */
export function registerSiteRoutes(
  app: FastifyInstance,
  { listPlans, sales }: SiteRoutesDependencies,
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
  if (!sales) return;
  void app.register((scope, _options, done) => {
    addFormBodyParser(scope);
    scope.post(`${SITE_PREFIX}/sales-requests`, async (request, reply) => {
      const fields = (request.body ?? {}) as Record<string, unknown>;
      const decision = await sales.consumeRateLimit(`site-sales:${request.ip}`, SALES_REQUESTS);
      if (!decision.allowed) {
        return reply.redirect(buildSalesReturnUrl(sales.siteUrl, fields, 'busy'), 303);
      }
      const trap = fields[SALES_TRAP_FIELD];
      if (typeof trap === 'string' && trap !== '') {
        return reply.redirect(buildSalesReturnUrl(sales.siteUrl, fields, 'sent'), 303);
      }
      const parsed = parseSalesRequest(fields);
      if ('invalid' in parsed) {
        return reply.redirect(buildSalesReturnUrl(sales.siteUrl, fields, 'invalid'), 303);
      }
      await sales.submitSalesRequest(parsed.request);
      return reply.redirect(buildSalesReturnUrl(sales.siteUrl, fields, 'sent'), 303);
    });
    done();
  });
}
