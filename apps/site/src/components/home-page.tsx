/**
 * Screen 185, the site's home page (P5-13): the hero with an email sign-up, the merchants'
 * logos, multi-store, what is included, figures, a merchant's words, the plans and the
 * closing band. Figures, logos and the quote are the design's placeholders until real ones
 * arrive (owner's decision, docs/tasks/P5-13-platform-site.md).
 * @module site
 */
import { formatNumber } from '@zkzok/i18n';
import { Button, Icon, Input, mergeClassNames, type IconName } from '@zkzok/ui';
import type { SiteMessageKey } from '../lib/site-messages.ts';
import { isSitePage } from '../lib/site-routes.ts';
import { useSite, useSiteText } from './site-context.tsx';
import { CheckLine, PlanCards, SectionHeading, SignUpBand } from './site-sections.tsx';
import { SITE_COLUMN, SitePageLink } from './site-shell.tsx';

/** A built picture: its formats and the fallback file (from Astro's image service). */
export interface SitePicture {
  readonly sources: readonly { readonly type: string; readonly srcSet: string }[];
  readonly src: string;
  readonly width: number;
  readonly height: number;
}

/** The merchants' names in the logo row (placeholders). */
const LOGO_KEYS = [
  'site.logos.olive',
  'site.logos.bayt',
  'site.logos.mazaj',
  'site.logos.nuqta',
  'site.logos.odeh',
  'site.logos.souq',
] as const satisfies readonly SiteMessageKey[];

/** The sample stores of the multi-store card: initials, name and 30-day sales. */
const SAMPLE_STORES = [
  { initials: 'UT', name: 'Urban Threads', sales: 32_400, meta: 'site.home.multiStore.store1' },
  { initials: 'KC', name: 'Urban Threads Kids', sales: 8100, meta: 'site.home.multiStore.store2' },
  { initials: 'HG', name: 'Home Goods', sales: 21_700, meta: 'site.home.multiStore.store3' },
  { initials: 'OU', name: 'Outlet KSA', sales: 12_900, meta: 'site.home.multiStore.store4' },
] as const;

/** What is included, with each feature's icon. */
const FEATURES = [
  { key: 'payments', icon: 'card' },
  { key: 'shipping', icon: 'truck' },
  { key: 'ai', icon: 'sparkles' },
  { key: 'languages', icon: 'languages' },
  { key: 'pos', icon: 'monitor' },
  { key: 'reports', icon: 'chart' },
] as const satisfies readonly { key: string; icon: IconName }[];

/** The figures row (placeholders). */
const FIGURES = ['merchants', 'countries', 'sold', 'uptime'] as const;

/**
 * The hero: the promise, an email that starts sign-up, and the admin's picture.
 *
 * @param props - The picture.
 * @param props.picture - The admin's home in the page's language.
 * @returns The hero.
 */
function HomeHero({ picture }: { readonly picture: SitePicture }): React.JSX.Element {
  const { appUrl } = useSite();
  const { t } = useSiteText();
  return (
    <section className={`${SITE_COLUMN} flex flex-col items-center gap-6 pt-20 text-center`}>
      <p className="inline-flex items-center gap-2 rounded-full bg-brand-subtle px-3 py-1.5 text-label-small text-brand">
        <Icon name="sparkles" size={14} />
        {t('site.home.eyebrow')}
      </p>
      <h1 className="max-w-4xl text-heading-h1 md:text-display-large">{t('site.home.title')}</h1>
      <p className="max-w-2xl text-body-large text-muted-foreground">{t('site.home.lede')}</p>
      <form
        action={`${appUrl}/sign-up`}
        method="get"
        className="flex w-full max-w-md flex-col gap-2.5 sm:flex-row"
      >
        <Input
          type="email"
          name="email"
          autoComplete="email"
          aria-label={t('site.home.email')}
          placeholder={t('site.home.emailPlaceholder')}
          className="flex-1"
        />
        <Button type="submit" variant="brand">
          <Icon name="arrowR" />
          {t('site.nav.startTrial')}
        </Button>
      </form>
      <ul className="flex flex-wrap justify-center gap-5 text-body-small text-muted-foreground">
        <CheckLine>{t('site.home.trust.card')}</CheckLine>
        <CheckLine>{t('site.home.trust.languages')}</CheckLine>
        <CheckLine>{t('site.home.trust.cancel')}</CheckLine>
      </ul>
      <picture className="mt-6 block w-full">
        {picture.sources.map((source) => (
          <source
            key={source.type}
            type={source.type}
            srcSet={source.srcSet}
            sizes="(min-width: 1280px) 1280px, 100vw"
          />
        ))}
        <img
          src={picture.src}
          width={picture.width}
          height={picture.height}
          alt={t('site.home.heroAlt')}
          fetchPriority="high"
          className="h-auto w-full"
        />
      </picture>
    </section>
  );
}

/**
 * The multi-store section: the promise and a card of sample stores.
 *
 * @returns The section.
 */
function HomeMultiStore(): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <section className={`${SITE_COLUMN} grid items-center gap-12 py-24 lg:grid-cols-2`}>
      <div className="flex flex-col gap-6">
        <SectionHeading
          eyebrow={t('site.home.multiStore.eyebrow')}
          title={t('site.home.multiStore.title')}
          lede={t('site.home.multiStore.body')}
        />
        <ul className="flex flex-col gap-3 text-body-default">
          <CheckLine>{t('site.home.multiStore.point1')}</CheckLine>
          <CheckLine>{t('site.home.multiStore.point2')}</CheckLine>
          <CheckLine>{t('site.home.multiStore.point3')}</CheckLine>
        </ul>
        {isSitePage('multiStore') && (
          <SitePageLink page="multiStore" className="text-label-default text-brand" />
        )}
      </div>
      <figure className="rounded-xl border border-border bg-card p-3 shadow-md">
        <figcaption className="px-3 py-2 text-body-small text-muted-foreground">
          {t('site.home.multiStore.stores')}
        </figcaption>
        <ul className="flex flex-col">
          {SAMPLE_STORES.map((store) => (
            <li key={store.initials} className="flex items-center gap-3 rounded-lg px-3 py-3">
              <span
                className="grid size-9 place-items-center rounded-md bg-foreground text-label-small text-background"
                dir="ltr"
              >
                {store.initials}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-label-default" dir="ltr">
                  {store.name}
                </span>
                <span className="text-body-small text-muted-foreground">{t(store.meta)}</span>
              </span>
              <span className="flex flex-col items-end">
                <span className="text-label-default" dir="ltr">
                  {formatNumber('en', store.sales, {
                    style: 'currency',
                    currency: 'USD',
                    notation: 'compact',
                    maximumFractionDigits: 1,
                  })}
                </span>
                <span className="text-body-small text-muted-foreground">
                  {t('site.home.multiStore.period')}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <p className="flex items-center gap-2 border-t border-border px-3 pt-3 pb-1 text-body-small text-muted-foreground">
          <Icon name="plus" size={14} />
          {t('site.home.multiStore.add')}
        </p>
      </figure>
    </section>
  );
}

/**
 * What is included: six features in a grid.
 *
 * @returns The section.
 */
function HomeFeatures(): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <section className="bg-muted py-24">
      <div className={`${SITE_COLUMN} flex flex-col gap-12`}>
        <SectionHeading
          centered
          eyebrow={t('site.home.features.eyebrow')}
          title={t('site.home.features.title')}
        />
        <ul className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feature) => (
            <li
              key={feature.key}
              className="flex flex-col gap-3 rounded-xl border border-border bg-card p-6"
            >
              <span className="grid size-9 place-items-center rounded-md bg-brand-subtle text-brand">
                <Icon name={feature.icon} size={18} />
              </span>
              <h3 className="text-heading-h5">
                {t(`site.home.features.${feature.key}.title` as SiteMessageKey)}
              </h3>
              <p className="text-body-default text-muted-foreground">
                {t(`site.home.features.${feature.key}.body` as SiteMessageKey)}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/**
 * The figures and the merchant's words (placeholders).
 *
 * @returns The two sections.
 */
function HomeProof(): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <>
      <section
        aria-label={t('site.home.stats.label')}
        className="bg-foreground py-16 text-background"
      >
        <dl className={`${SITE_COLUMN} grid grid-cols-2 gap-8 text-center lg:grid-cols-4`}>
          {FIGURES.map((figure) => (
            <div key={figure} className="flex flex-col-reverse gap-1">
              <dt className="text-body-default opacity-80">
                {t(`site.home.stats.${figure}` as SiteMessageKey)}
              </dt>
              <dd className="text-display-medium" dir="ltr">
                {t(`site.home.stats.${figure}Value` as SiteMessageKey)}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <figure
        className={mergeClassNames(
          SITE_COLUMN,
          'flex max-w-4xl flex-col items-center gap-6 py-24 text-center',
        )}
      >
        <blockquote className="text-heading-h3">{t('site.home.quote')}</blockquote>
        <figcaption className="flex flex-col">
          <span className="text-label-default">{t('site.home.quoteName')}</span>
          <span className="text-body-small text-muted-foreground">{t('site.home.quoteRole')}</span>
        </figcaption>
      </figure>
    </>
  );
}

/**
 * Screen 185.
 *
 * @param props - The hero's picture.
 * @param props.picture - The admin's home in the page's language.
 * @returns The page's content.
 */
export function SiteHomePage({ picture }: { readonly picture: SitePicture }): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <>
      <HomeHero picture={picture} />
      <section className={`${SITE_COLUMN} flex flex-col items-center gap-6 py-16`}>
        <h2 className="text-body-small text-muted-foreground">{t('site.home.logos')}</h2>
        <ul className="flex flex-wrap justify-center gap-x-12 gap-y-4 text-heading-h5 text-muted-foreground">
          {LOGO_KEYS.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ul>
      </section>
      <HomeMultiStore />
      <HomeFeatures />
      <HomeProof />
      <section className="bg-muted py-24">
        <div className={`${SITE_COLUMN} flex flex-col gap-12`}>
          <SectionHeading
            centered
            eyebrow={t('site.pricing.eyebrow')}
            title={t('site.pricing.title')}
            lede={t('site.pricing.lede')}
          />
          <div className="mx-auto w-full max-w-5xl">
            <PlanCards />
          </div>
          {isSitePage('pricing') && (
            <p className="text-center">
              <SitePageLink page="pricing" className="text-label-default text-brand" />
            </p>
          )}
        </div>
      </section>
      <SignUpBand />
    </>
  );
}
