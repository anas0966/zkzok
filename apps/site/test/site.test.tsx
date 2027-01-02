// The platform site (P5-13): addresses in both languages, messages in step, build settings,
// the plans read from the API and refreshed in the page, the security headers, and the pages
// as they are built (home and 404, in Arabic and English).
import { compareCatalogs } from '@zkzok/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SitePage } from '../src/components/site-page.tsx';
import { buildOtherLanguagePath } from '../src/components/site-shell.tsx';
import { refreshPlanPrices } from '../src/lib/plan-prices.ts';
import { readSiteConfig } from '../src/lib/site-config.ts';
import { buildSiteContentSecurityPolicy, buildSiteHeadersFile } from '../src/lib/site-headers.ts';
import { HEADER_MENUS, listBuiltPages } from '../src/lib/site-menus.ts';
import { SITE_CATALOGS } from '../src/lib/site-messages.ts';
import { buildSitePicture } from '../src/lib/site-pictures.ts';
import { fetchSitePlans, formatPlanPrice, parseSitePlans } from '../src/lib/site-plans.ts';
import {
  buildSitePath,
  isSitePage,
  listSiteRoutes,
  type SitePageKey,
} from '../src/lib/site-routes.ts';
import { PICTURE, PLANS } from './site-fixtures.ts';

/**
 * Answers a fetch with a JSON body.
 *
 * @param body - The body.
 * @param status - The status.
 * @returns The fetch.
 */
function answerWith(body: unknown, status = 200): typeof fetch {
  return () => Promise.resolve(Response.json(body, { status }));
}

describe('the site addresses', () => {
  it('puts Arabic at the root and English under /en/, every page in both', () => {
    expect(buildSitePath('ar', 'home')).toBe('/');
    expect(buildSitePath('en', 'home')).toBe('/en/');
    expect(listSiteRoutes().slice(0, 2)).toEqual([
      { slug: undefined, route: { page: 'home', locale: 'ar' } },
      { slug: 'pricing', route: { page: 'pricing', locale: 'ar' } },
    ]);
    expect(listSiteRoutes().map(({ slug }) => slug)).toContain('en/features/multi-store');
    expect(buildSitePath('en', 'ai')).toBe('/en/features/ai-assistant/');
    expect(buildOtherLanguagePath('ar', 'home')).toBe('/en/');
    expect(buildOtherLanguagePath('en', 'notFound')).toBe('/');
    expect(isSitePage('home')).toBe(true);
    expect(isSitePage('contact')).toBe(true);
    expect(() => buildSitePath('en', 'blog' as SitePageKey)).toThrow(/not built/u);
    expect(HEADER_MENUS.flatMap(listBuiltPages)).toEqual([
      'features',
      'multiStore',
      'payments',
      'shipping',
      'ai',
      'pos',
      'analytics',
      'fashion',
      'saudi',
      'enterprise',
      'pricing',
      'security',
      'contact',
    ]);
  });

  it('has the same messages in Arabic and English', () => {
    expect(compareCatalogs(SITE_CATALOGS.en, SITE_CATALOGS.ar)).toEqual([]);
  });
});

describe('the build settings', () => {
  it('defaults to the local apps and refuses an address that is not http(s)', () => {
    expect(readSiteConfig({})).toEqual({
      apiUrl: 'http://127.0.0.1:3000',
      appUrl: 'http://localhost:4320',
      siteUrl: 'http://127.0.0.1:4350',
    });
    expect(readSiteConfig({ APP_URL: 'https://app.zkzok.com/' }).appUrl).toBe(
      'https://app.zkzok.com',
    );
    expect(() => readSiteConfig({ SITE_API_URL: 'javascript:alert(1)' })).toThrow(/SITE_API_URL/u);
  });

  it('allows the site, the API for prices and the admin for sign-up, nothing else', () => {
    const config = { apiUrl: 'https://api.zkzok.com', appUrl: 'https://app.zkzok.com' };
    expect(buildSiteContentSecurityPolicy(config)).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src https://api.zkzok.com; form-action 'self' https://app.zkzok.com https://api.zkzok.com; base-uri 'none'; frame-ancestors 'none'",
    );
    const headers = buildSiteHeadersFile(config);
    expect(headers).toContain('X-Frame-Options: DENY');
    expect(headers).toContain('/_astro/*\n  Cache-Control: public, max-age=31536000, immutable');
  });
});

describe('the plans', () => {
  it('reads the three plans and refuses a missing or broken one', async () => {
    expect(parseSitePlans({ plans: [...PLANS].reverse() })).toEqual(PLANS);
    expect(() => parseSitePlans({})).toThrow(/no plans list/u);
    expect(() => parseSitePlans({ plans: PLANS.slice(0, 2) })).toThrow(/"advanced"/u);
    expect(() =>
      parseSitePlans({ plans: [...PLANS.slice(0, 2), { ...PLANS[2], monthlyCents: -1 }] }),
    ).toThrow(/"advanced"/u);
    await expect(fetchSitePlans('http://api', answerWith({ plans: PLANS }))).resolves.toEqual(
      PLANS,
    );
    await expect(fetchSitePlans('http://api', answerWith({}, 503))).rejects.toThrow(/HTTP 503/u);
  });

  it('formats a price as the design writes it, without cents when it has none', () => {
    expect(formatPlanPrice(2900)).toBe('$29');
    expect(formatPlanPrice(2320)).toBe('$23.20');
  });

  it('refreshes the prices in a page, and leaves them when the API fails', async () => {
    document.documentElement.lang = 'en';
    document.head.innerHTML = '<meta name="zkzok-api" content="http://api">';
    document.body.innerHTML =
      '<span data-plan-price="pro" data-plan-period="monthly">$79</span>' +
      '<span data-plan-price="pro" data-plan-period="yearly">$63.20</span>' +
      '<span data-plan-price="gold">$1</span>';
    const raised = PLANS.map((plan) =>
      plan.id === 'pro' ? { ...plan, monthlyCents: 8900 } : plan,
    );
    expect(await refreshPlanPrices(document, answerWith({ plans: raised }))).toBe(2);
    expect(document.body.textContent).toBe('$89$63.20$1');
    expect(await refreshPlanPrices(document, answerWith({}, 500))).toBe(0);
    expect(await refreshPlanPrices(document, () => Promise.reject(new Error('offline')))).toBe(0);
    document.head.innerHTML = '';
    expect(await refreshPlanPrices(document, answerWith({ plans: PLANS }))).toBe(0);
  });
});

describe('the pages as built', () => {
  it('builds the home page with the published prices and sign-up links', () => {
    const html = renderToStaticMarkup(
      <SitePage
        route={{ page: 'home', locale: 'en' }}
        appUrl="https://app.zkzok.com"
        apiUrl="http://api"
        plans={PLANS}
        picture={PICTURE}
      />,
    );
    expect(html).toContain('Run every store you own from one place');
    expect(html).toContain('data-plan-price="pro" data-plan-period="monthly">$79<');
    expect(html).toContain('1 staff account');
    expect(html).toContain('Unlimited staff');
    expect(html).toContain('action="https://app.zkzok.com/sign-up"');
    expect(html).toContain('href="https://app.zkzok.com/sign-up?plan=advanced"');
    expect(html).toContain('href="/" hrefLang="ar"');
    expect(html).toContain('type="image/avif"');
    expect(html).toContain('Free for 14 days.');
  });

  it('builds the Arabic home page and the 404 pages', () => {
    const arabic = renderToStaticMarkup(
      <SitePage
        route={{ page: 'home', locale: 'ar' }}
        appUrl="http://app"
        apiUrl="http://api"
        plans={PLANS}
        picture={PICTURE}
      />,
    );
    expect(arabic).toContain('أدِر كل متاجرك من مكان واحد');
    expect(arabic).toContain('href="/en/" hrefLang="en"');
    const missing = renderToStaticMarkup(
      <SitePage
        route={{ page: 'notFound', locale: 'en' }}
        appUrl="http://app"
        apiUrl="http://api"
        plans={[]}
      />,
    );
    expect(missing).toContain('We couldn’t find that page');
    expect(missing).toContain('href="http://app/sign-in"');
    expect(() =>
      renderToStaticMarkup(
        <SitePage
          route={{ page: 'home', locale: 'en' }}
          appUrl="http://app"
          apiUrl="http://api"
          plans={PLANS}
        />,
      ),
    ).toThrow(/hero picture/u);
  });

  it('builds a picture in AVIF and WebP with a PNG fallback', async () => {
    const picture = await buildSitePicture(
      (format) =>
        Promise.resolve({
          src: `/hero.${format}`,
          srcSet: { attribute: `/hero-640.${format} 640w` },
          attributes: {},
        }),
      { width: 1280, height: 922 },
    );
    expect(picture).toEqual({
      sources: [
        { type: 'image/avif', srcSet: '/hero-640.avif 640w' },
        { type: 'image/webp', srcSet: '/hero-640.webp 640w' },
      ],
      src: '/hero.png',
      width: 1280,
      height: 922,
    });
  });
});
