/**
 * Refreshes the plan prices on a site page from the API (P5-13): the built page already has
 * the prices of the day it was built; a plan published since then shows at once.
 * @module site
 */
import { calculateMonthlyOfYearly, formatPlanPrice, parseSitePlans } from './site-plans.ts';

/** The page element that names the API. */
const API_META_SELECTOR = 'meta[name="zkzok-api"]';

/**
 * Reads the plans from the API named in the page and rewrites every `[data-plan-price]`: the
 * monthly price, or a month of the yearly plan for `data-plan-period="yearly"`.
 * Any failure leaves the built prices as they are.
 *
 * @param page - The document.
 * @param fetcher - The fetch to use (tests pass their own).
 * @returns How many prices were written.
 * @see formatPlanPrice - the same format as the build.
 */
export async function refreshPlanPrices(
  page: Document,
  fetcher: typeof fetch = fetch,
): Promise<number> {
  const prices = page.querySelectorAll<HTMLElement>('[data-plan-price]');
  const apiUrl = page.querySelector<HTMLMetaElement>(API_META_SELECTOR)?.content;
  if (prices.length === 0 || !apiUrl) return 0;
  try {
    const response = await fetcher(`${apiUrl}/site/v1/plans`, { credentials: 'omit' });
    if (!response.ok) return 0;
    const plans = parseSitePlans(await response.json());
    let written = 0;
    for (const element of prices) {
      const plan = plans.find((candidate) => candidate.id === element.dataset['planPrice']);
      if (!plan) continue;
      const cents =
        element.dataset['planPeriod'] === 'yearly'
          ? calculateMonthlyOfYearly(plan)
          : plan.monthlyCents;
      element.textContent = formatPlanPrice(cents);
      written += 1;
    }
    return written;
  } catch {
    return 0;
  }
}
