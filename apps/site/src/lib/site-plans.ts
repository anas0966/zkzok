/**
 * The plans the site shows (P5-13): read from the API's public `GET /site/v1/plans` when the
 * site is built, and again in the browser (`scripts/plan-prices.ts`), so a price on the site
 * is always the published one.
 * @module site
 */
import { formatNumber } from '@zkzok/i18n';

/** The plans the site shows, cheapest first. */
export const SITE_PLAN_IDS = ['basic', 'pro', 'advanced'] as const;

/** A plan's id. */
export type SitePlanId = (typeof SITE_PLAN_IDS)[number];

/** A plan as published: prices in USD cents, and limits where `null` is unlimited. */
export interface SitePlan {
  readonly id: SitePlanId;
  readonly monthlyCents: number;
  readonly yearlyCents: number;
  readonly trialDays: number;
  readonly staffSeats: number | null;
  readonly locations: number | null;
}

/**
 * Reads the API's answer, refusing anything that is not the three plans with whole numbers.
 *
 * @param body - The parsed JSON answer.
 * @returns The plans, in the site's order.
 * @throws Error when a plan is missing or a field is not what the site expects.
 */
export function parseSitePlans(body: unknown): SitePlan[] {
  const plans = (body as { plans?: unknown } | null)?.plans;
  if (!Array.isArray(plans)) throw new Error('The plans answer has no plans list.');
  const isCount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0;
  const isLimit = (value: unknown) => value === null || isCount(value);
  return SITE_PLAN_IDS.map((id) => {
    const plan = (plans as Record<string, unknown>[]).find((candidate) => candidate['id'] === id);
    if (
      !plan ||
      !isCount(plan['monthlyCents']) ||
      !isCount(plan['yearlyCents']) ||
      !isCount(plan['trialDays']) ||
      !isLimit(plan['staffSeats']) ||
      !isLimit(plan['locations'])
    ) {
      throw new Error(`The plans answer has no valid "${id}" plan.`);
    }
    return plan as unknown as SitePlan;
  });
}

/**
 * Fetches the published plans from the API.
 *
 * @param apiUrl - The API's address.
 * @param fetcher - The fetch to use (tests pass their own).
 * @returns The plans.
 * @throws Error when the API does not answer them: the build stops rather than show a wrong price.
 * @see parseSitePlans - reads the answer.
 */
export async function fetchSitePlans(
  apiUrl: string,
  fetcher: typeof fetch = fetch,
): Promise<SitePlan[]> {
  const response = await fetcher(`${apiUrl}/site/v1/plans`);
  if (!response.ok) {
    throw new Error(
      `The plans could not be read from ${apiUrl} (HTTP ${String(response.status)}).`,
    );
  }
  return parseSitePlans(await response.json());
}

/**
 * Formats a price in US dollars as the design writes it in both languages: `$29`, or
 * `$23.20` when it has cents (Arabic number formats write `US$`). Shown left to right.
 *
 * @param cents - The price in cents.
 * @returns The price.
 */
export function formatPlanPrice(cents: number): string {
  const whole = cents % 100 === 0;
  return formatNumber('en', cents / 100, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
}

/**
 * Works out what a month costs on the yearly plan, as the pricing page shows it.
 *
 * @param plan - The plan.
 * @returns The yearly price divided by twelve, rounded down to the cent.
 */
export function calculateMonthlyOfYearly(plan: SitePlan): number {
  return Math.floor(plan.yearlyCents / 12);
}

/**
 * Works out the smallest saving of paying yearly across the plans, for the period switch's
 * badge: no plan saves less than it says.
 *
 * @param plans - The plans.
 * @returns The saving in whole percent, rounded down; 0 when no plan saves.
 */
export function calculateYearlySaving(plans: readonly SitePlan[]): number {
  const savings = plans
    .filter((plan) => plan.monthlyCents > 0)
    .map((plan) => 1 - plan.yearlyCents / (plan.monthlyCents * 12));
  return savings.length === 0 ? 0 : Math.max(0, Math.floor(Math.min(...savings) * 100 + 1e-9));
}
