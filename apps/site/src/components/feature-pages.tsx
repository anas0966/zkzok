/**
 * The feature pages (P5-13): screen 187, every feature by category, and screens 188–193, one
 * template for each feature (hero, product shot, benefits, two sections with a card, a
 * merchant's words, related features). Cards link only to pages the site builds.
 * @module site
 */
import { Button, Icon, mergeClassNames } from '@zkzok/ui';
import { FEATURE_CATEGORIES, FEATURE_PAGE_SETUPS, listFeatureRows } from '../lib/site-features.ts';
import { hasSiteMessage, type SiteMessageKey } from '../lib/site-messages.ts';
import {
  buildSitePath,
  isSitePage,
  type FeaturePageKey,
  type SitePageKey,
} from '../lib/site-routes.ts';
import type { SitePicture } from './home-page.tsx';
import { useSite, useSiteText } from './site-context.tsx';
import { CheckLine, SectionHeading, SignUpBand } from './site-sections.tsx';
import { SITE_COLUMN } from './site-shell.tsx';

/**
 * A feature card: icon, title, text and, when the feature has its page, "Learn more".
 *
 * @param props - The card.
 * @param props.icon - Its icon.
 * @param props.title - Its title.
 * @param props.body - Its text.
 * @param props.page - The feature's page, or `null`.
 * @returns The card.
 */
function FeatureCardItem({
  icon,
  title,
  body,
  page,
}: {
  readonly icon: React.ComponentProps<typeof Icon>['name'];
  readonly title: string;
  readonly body: string;
  readonly page: SitePageKey | null;
}): React.JSX.Element {
  const { route } = useSite();
  const { t } = useSiteText();
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-border bg-card p-6">
      <span className="grid size-9 place-items-center rounded-md bg-brand-subtle text-brand">
        <Icon name={icon} size={18} />
      </span>
      <h3 className="text-heading-h5">{title}</h3>
      <p className="flex-1 text-body-default text-muted-foreground">{body}</p>
      {page !== null && isSitePage(page) && (
        <a
          href={buildSitePath(route.locale, page)}
          className="inline-flex items-center gap-1.5 text-label-default text-brand"
        >
          {t('site.feature.learnMore')}
          <span className="sr-only">{title}</span>
          <Icon name="arrowR" size={14} />
        </a>
      )}
    </li>
  );
}

/**
 * Screen 187: the features by category, with a jump list to each.
 *
 * @returns The page's content.
 */
export function SiteFeaturesPage(): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <>
      <section
        className={`${SITE_COLUMN} flex flex-col items-center gap-6 pt-20 pb-12 text-center`}
      >
        <SectionHeading
          centered
          level={1}
          eyebrow={t('site.features.eyebrow')}
          title={t('site.features.title')}
          lede={t('site.features.lede')}
        />
        <nav aria-label={t('site.features.jump')}>
          <ul className="flex flex-wrap justify-center gap-2">
            {FEATURE_CATEGORIES.map(({ key }) => (
              <li key={key}>
                <a
                  href={`#${key}`}
                  className="block rounded-full border border-border px-4 py-1.5 text-label-default hover:bg-muted"
                >
                  {t(`site.features.${key}.tab`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </section>
      {FEATURE_CATEGORIES.map(({ key, items }, index) => (
        <section
          key={key}
          id={key}
          className={mergeClassNames('scroll-mt-8 py-16', index % 2 === 1 && 'bg-muted')}
        >
          <div className={`${SITE_COLUMN} flex flex-col gap-8`}>
            <SectionHeading
              eyebrow={t(`site.features.${key}.eyebrow`)}
              title={t(`site.features.${key}.title`)}
            />
            <ul className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
              {items.map((item, itemIndex) => {
                const base = `site.features.${key}.item${String(itemIndex + 1)}`;
                return (
                  <FeatureCardItem
                    key={base}
                    icon={item.icon}
                    page={item.page}
                    title={t(`${base}.title` as SiteMessageKey)}
                    body={t(`${base}.body` as SiteMessageKey)}
                  />
                );
              })}
            </ul>
          </div>
        </section>
      ))}
      <SignUpBand />
    </>
  );
}

/**
 * A split section of a feature page: text with three points (and maybe a link) beside a
 * card of rows. The second section puts the card first, as the design does.
 *
 * @param props - The page and the section.
 * @param props.page - The feature page.
 * @param props.split - The section, 1 or 2.
 * @returns The section.
 */
function FeatureSplit({
  page,
  split,
}: {
  readonly page: FeaturePageKey;
  readonly split: 1 | 2;
}): React.JSX.Element {
  const { route } = useSite();
  const { t } = useSiteText();
  const base = `site.feature.${page}.split${String(split)}`;
  const read = (part: string) => t(`${base}.${part}` as SiteMessageKey);
  const link = FEATURE_PAGE_SETUPS[page].splitLink;
  return (
    <section className={`${SITE_COLUMN} grid items-center gap-12 py-20 lg:grid-cols-2`}>
      <div className={mergeClassNames('flex flex-col gap-6', split === 2 && 'lg:order-2')}>
        <SectionHeading eyebrow={read('eyebrow')} title={read('title')} lede={read('body')} />
        <ul className="flex flex-col gap-3 text-body-default">
          {[1, 2, 3].map((point) => (
            <CheckLine key={point}>{read(`point${String(point)}`)}</CheckLine>
          ))}
        </ul>
        {link && isSitePage(link) && hasSiteMessage(`${base}.link`) && (
          <a href={buildSitePath(route.locale, link)} className="text-label-default text-brand">
            {read('link')}
          </a>
        )}
      </div>
      <figure className="rounded-xl border border-border bg-card p-3 shadow-md">
        <figcaption className="px-3 py-2 text-body-small text-muted-foreground">
          {read('visual')}
        </figcaption>
        <ul className="flex flex-col">
          {listFeatureRows(page, split).map((row) => {
            const rowBase = `${base}.row${String(row)}`;
            return (
              <li key={row} className="flex items-center gap-3 rounded-lg px-3 py-3">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-label-default">
                    {t(`${rowBase}.name` as SiteMessageKey)}
                  </span>
                  {hasSiteMessage(`${rowBase}.meta`) && (
                    <span className="text-body-small text-muted-foreground">
                      {t(`${rowBase}.meta` as SiteMessageKey)}
                    </span>
                  )}
                </span>
                {hasSiteMessage(`${rowBase}.value`) && (
                  <span className="text-label-default">
                    {t(`${rowBase}.value` as SiteMessageKey)}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </figure>
    </section>
  );
}

/**
 * Screens 188–193: one feature's page.
 *
 * @param props - The feature and its product shot.
 * @param props.page - The feature page.
 * @param props.shot - The product shot in the page's language, when there is one.
 * @returns The page's content.
 */
export function SiteFeaturePage({
  page,
  shot,
}: {
  readonly page: FeaturePageKey;
  readonly shot?: SitePicture;
}): React.JSX.Element {
  const { appUrl, route } = useSite();
  const { t } = useSiteText();
  const base = `site.feature.${page}`;
  const read = (part: string) => t(`${base}.${part}` as SiteMessageKey);
  const setup = FEATURE_PAGE_SETUPS[page];
  return (
    <>
      <section
        className={`${SITE_COLUMN} flex flex-col items-center gap-6 pt-20 pb-12 text-center`}
      >
        <SectionHeading
          centered
          level={1}
          eyebrow={read('eyebrow')}
          title={read('title')}
          lede={read('lede')}
        />
        <div className="flex flex-wrap justify-center gap-3">
          <Button asChild variant="brand">
            <a href={`${appUrl}/sign-up`}>{t('site.nav.startTrial')}</a>
          </Button>
          {isSitePage('pricing') && (
            <Button asChild variant="outline">
              <a href={buildSitePath(route.locale, 'pricing')}>{t('site.link.pricing')}</a>
            </Button>
          )}
        </div>
      </section>
      {shot && (
        <div className={mergeClassNames(SITE_COLUMN, 'max-w-6xl')}>
          <picture className="block">
            {shot.sources.map((source) => (
              <source
                key={source.type}
                type={source.type}
                srcSet={source.srcSet}
                sizes="(min-width: 1122px) 1122px, 100vw"
              />
            ))}
            <img
              src={shot.src}
              width={shot.width}
              height={shot.height}
              alt={read('title')}
              fetchPriority="high"
              className="h-auto w-full"
            />
          </picture>
        </div>
      )}
      <section className={`${SITE_COLUMN} py-20`}>
        <ul className="grid gap-5 md:grid-cols-3">
          {setup.benefitIcons.map((icon, index) => (
            <FeatureCardItem
              key={icon}
              icon={icon}
              page={null}
              title={read(`benefit${String(index + 1)}.title`)}
              body={read(`benefit${String(index + 1)}.body`)}
            />
          ))}
        </ul>
      </section>
      <FeatureSplit page={page} split={1} />
      <FeatureSplit page={page} split={2} />
      {hasSiteMessage(`${base}.quote`) && (
        <figure className="bg-muted">
          <div className={`${SITE_COLUMN} flex flex-col items-center gap-6 py-20 text-center`}>
            <blockquote className="max-w-4xl text-heading-h3">{read('quote')}</blockquote>
            <figcaption className="flex flex-col">
              <span className="text-label-default">{read('quoteName')}</span>
              <span className="text-body-small text-muted-foreground">{read('quoteRole')}</span>
            </figcaption>
          </div>
        </figure>
      )}
      <section className={`${SITE_COLUMN} flex flex-col gap-8 py-20`}>
        <h2 className="text-heading-h2">{t('site.feature.related')}</h2>
        <ul className="grid gap-5 md:grid-cols-3">
          {setup.related.map((related, index) => (
            <FeatureCardItem
              key={`related${String(index)}`}
              icon="blocks"
              page={related}
              title={read(`related${String(index + 1)}.title`)}
              body={read(`related${String(index + 1)}.body`)}
            />
          ))}
        </ul>
      </section>
      <SignUpBand />
    </>
  );
}
