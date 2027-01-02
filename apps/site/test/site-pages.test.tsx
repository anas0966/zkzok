// The platform site's pricing and feature pages (P5-13, 186–193) as they are built: both
// periods with the published prices and the real saving, limits from the plans, questions,
// the features overview linking only to built pages, and the feature template's parts.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { listCompareCells } from '../src/components/pricing-page.tsx';
import { readPlanFeatureKey } from '../src/components/site-sections.tsx';
import { SitePage } from '../src/components/site-page.tsx';
import { FEATURE_PAGE_SETUPS, listFeatureRows } from '../src/lib/site-features.ts';
import { readPictureName } from '../src/lib/site-pictures.ts';
import { calculateMonthlyOfYearly, calculateYearlySaving } from '../src/lib/site-plans.ts';
import { BASIC, PLANS, PRO } from './site-fixtures.ts';
import { FEATURE_PAGES, TOPIC_PAGES, type SiteRoute } from '../src/lib/site-routes.ts';
import { listTopicParts } from '../src/lib/site-topics.ts';

/**
 * Builds a page as Astro does.
 *
 * @param route - The page and its language.
 * @returns Its HTML.
 */
function buildPage(route: SiteRoute): string {
  // Interpolated values come wrapped in isolation marks; the assertions read the plain text.
  return renderToStaticMarkup(
    <SitePage route={route} appUrl="http://app" plans={PLANS} />,
  ).replaceAll(/[\u2068\u2069]/gu, '');
}

describe('the plans on the pricing page', () => {
  it('works out a month of the yearly plan and the smallest yearly saving', () => {
    expect(calculateMonthlyOfYearly(PRO)).toBe(6320);
    expect(calculateYearlySaving(PLANS)).toBe(20);
    expect(calculateYearlySaving([{ ...BASIC, yearlyCents: 34_800 }])).toBe(0);
    expect(calculateYearlySaving([])).toBe(0);
    expect(readPlanFeatureKey(BASIC, 'pricing')).toBe('site.plan.basic.pricingFeature2');
    expect(readPlanFeatureKey(PRO, 'pricing')).toBe('site.plan.pro.feature2');
    expect(readPlanFeatureKey(BASIC, 'home')).toBe('site.plan.basic.feature2');
    expect(listCompareCells({ label: 'staff', cells: 'staffSeats' }, PLANS)).toEqual([
      1,
      15,
      'unlimited',
    ]);
    expect(listCompareCells({ label: 'pos', cells: ['no', 'yes', 'yes'] }, PLANS)).toEqual([
      'no',
      'yes',
      'yes',
    ]);
  });

  it('builds both periods, yearly chosen, with the limits, the saving and the questions', () => {
    const html = buildPage({ page: 'pricing', locale: 'en' });
    expect(html).toContain('Pricing that grows store by store');
    expect(html).toContain('name="period" checked="" value="yearly"');
    expect(html).toContain('Save 20%');
    expect(html).toContain('data-plan-price="pro" data-plan-period="yearly">$63.20<');
    expect(html).toContain('data-plan-price="pro" data-plan-period="monthly">$79<');
    expect(html).toContain('COD, bank transfer &amp; payment apps');
    expect(html).toContain('Three Pro stores cost $225.15 a month instead of $237.');
    expect(html).toContain('>0%<');
    expect(html).toContain('<details open=""');
    expect(html).toContain('Is there a fee for cash on delivery?');
    expect(buildPage({ page: 'pricing', locale: 'ar' })).toContain('أسعار تنمو متجرًا بعد متجر');
  });
});

describe('the feature pages', () => {
  it('links the overview only to built pages', () => {
    const html = buildPage({ page: 'features', locale: 'en' });
    expect(html).toContain('Everything you need to sell, in one place');
    expect(html).toContain('href="/en/features/point-of-sale/"');
    expect(html).toContain('href="#grow"');
    expect(html).not.toContain('/en/features/online-store/');
    expect(html).toContain('href="/en/security/"');
    expect(html).not.toContain('/en/contact/');
  });

  it('builds each feature page with its cards, quote and related features', () => {
    for (const page of FEATURE_PAGES) {
      expect(FEATURE_PAGE_SETUPS[page].benefitIcons).toHaveLength(3);
      expect(listFeatureRows(page, 1).length).toBeGreaterThan(0);
      expect(buildPage({ page, locale: 'ar' })).toContain('<h1');
    }
    expect(listFeatureRows('ai', 1)).toEqual([1]);
    const payments = buildPage({ page: 'payments', locale: 'en' });
    expect(payments).toContain('Get paid the way your customers like to pay');
    expect(payments).toContain('zkzok never holds your money');
    expect(payments).toContain('2.9% + 30¢');
    expect(payments).toContain('Hani Mansour');
    expect(payments).toContain('href="/en/features/shipping/"');
    const multiStore = buildPage({ page: 'multiStore', locale: 'en' });
    expect(multiStore).toMatch(/href="\/en\/pricing\/"[^>]*>See pricing per store</u);
    expect(buildPage({ page: 'shipping', locale: 'en' })).not.toContain('<blockquote');
  });

  it('names each page picture by its page and language', () => {
    expect(readPictureName({ page: 'home', locale: 'ar' })).toBe('hero-ar.png');
    expect(readPictureName({ page: 'multiStore', locale: 'en' })).toBe('shot-multi-store-en.png');
    expect(readPictureName({ page: 'pricing', locale: 'en' })).toBeNull();
  });
});

describe('the topic and terms pages', () => {
  it('builds each topic with the extras its messages have', () => {
    for (const page of TOPIC_PAGES) {
      expect(listTopicParts(page, { name: 'item', field: 'title' })).toHaveLength(6);
    }
    expect(listTopicParts('security', { name: 'card', field: 'name' })).toHaveLength(4);
    expect(listTopicParts('security', { name: 'stat', field: 'value' })).toEqual([]);
    const fashion = buildPage({ page: 'fashion', locale: 'en' });
    expect(fashion).toContain('Built for fashion brands that move fast');
    expect(fashion).toContain('returns with the size advisor');
    expect(fashion).toContain('Rana Odeh');
    expect(fashion).not.toContain('Questions, answered');
    const saudi = buildPage({ page: 'saudi', locale: 'ar' });
    expect(saudi).toContain('كل ما تحتاجه للبيع في السعودية');
    expect(saudi).toContain('هل يمكنني تقديم الدفع عند الاستلام؟');
    const security = buildPage({ page: 'security', locale: 'en' });
    expect(security).toContain('Found a vulnerability?');
    expect(security).not.toContain('<blockquote');
  });

  it('builds the terms as a marked draft with their contents and the other language', () => {
    const terms = buildPage({ page: 'terms', locale: 'en' });
    expect(terms).toContain('Draft awaiting legal review');
    expect(terms).toContain('href="#section-9"');
    expect(terms).toContain('href="/terms/" hrefLang="ar"');
    expect(terms).toContain('Nothing is deleted.');
    expect(buildPage({ page: 'terms', locale: 'ar' })).toContain('href="/en/terms/" hrefLang="en"');
  });
});
