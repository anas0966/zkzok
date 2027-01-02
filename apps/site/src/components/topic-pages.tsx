/**
 * The topic pages (P5-13): screens 194 (fashion), 195 (Saudi Arabia) and 202 (security),
 * one template with a hero, a row of cards, a grid of six and the extras each page has
 * (figures, a quote, questions or a note); and screen 210, the terms of service (a draft
 * awaiting legal review, said so on the page).
 * @module site
 */
import { Button, Icon } from '@zkzok/ui';
import { hasSiteMessage, type SiteMessageKey } from '../lib/site-messages.ts';
import {
  buildSitePath,
  isSitePage,
  type SiteLocale,
  type TopicPageKey,
} from '../lib/site-routes.ts';
import { TOPIC_PAGE_SETUPS, listTopicParts } from '../lib/site-topics.ts';
import { useSite, useSiteText } from './site-context.tsx';
import { EnterpriseSalesSection } from './sales-pages.tsx';
import { FaqSection, LogoRow, SectionHeading, SignUpBand } from './site-sections.tsx';
import { SITE_COLUMN, SitePageLink } from './site-shell.tsx';

/** How many sections the terms have. */
const TERMS_SECTIONS = 9;

/**
 * Screens 194, 195 and 202: one topic's page.
 *
 * @param props - The topic.
 * @param props.page - The topic page.
 * @returns The page's content.
 */
export function SiteTopicPage({ page }: { readonly page: TopicPageKey }): React.JSX.Element {
  const { appUrl } = useSite();
  const { t } = useSiteText();
  const base = `site.topic.${page}`;
  const read = (part: string) => t(`${base}.${part}` as SiteMessageKey);
  const setup = TOPIC_PAGE_SETUPS[page];
  const stats = listTopicParts(page, { name: 'stat', field: 'value' });
  const faq = listTopicParts(page, { name: 'faq', field: 'q' });
  const cards = listTopicParts(page, { name: 'card', field: 'name' });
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
        <Button asChild variant="brand">
          <a href={`${appUrl}/sign-up`}>{t('site.nav.startTrial')}</a>
        </Button>
      </section>
      {hasSiteMessage(`${base}.logos`) && <LogoRow title={read('logos')} />}
      {cards.length > 0 && (
        <section className={`${SITE_COLUMN} pb-12`}>
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]">
            {cards.map((card) => (
              <li
                key={card}
                className="flex items-center gap-3 rounded-xl border border-border bg-card p-5"
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-md bg-muted">
                  <Icon name={setup.cardIcon} size={18} />
                </span>
                <span className="flex flex-col">
                  <span className="text-label-default">{read(`card${String(card)}.name`)}</span>
                  <span className="text-body-small text-muted-foreground">
                    {read(`card${String(card)}.meta`)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="bg-muted py-20">
        <div className={`${SITE_COLUMN} flex flex-col gap-10`}>
          <SectionHeading centered eyebrow={read('grid.eyebrow')} title={read('grid.title')} />
          <ul className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {listTopicParts(page, { name: 'item', field: 'title' }).map((item) => (
              <li
                key={item}
                className="flex flex-col gap-3 rounded-xl border border-border bg-card p-6"
              >
                <span className="grid size-9 place-items-center rounded-md bg-brand-subtle text-brand">
                  <Icon name={setup.gridIcons[item - 1] ?? 'check'} size={18} />
                </span>
                <h3 className="text-heading-h5">{read(`item${String(item)}.title`)}</h3>
                <p className="text-body-default text-muted-foreground">
                  {read(`item${String(item)}.body`)}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>
      {stats.length > 0 && (
        <section aria-label={t('site.topic.stats')} className="bg-foreground py-16 text-background">
          <dl className={`${SITE_COLUMN} grid grid-cols-2 gap-8 text-center lg:grid-cols-4`}>
            {stats.map((stat) => (
              <div key={stat} className="flex flex-col-reverse gap-1">
                <dt className="text-body-default opacity-80">
                  {read(`stat${String(stat)}.label`)}
                </dt>
                <dd className="text-display-medium" dir="ltr">
                  {read(`stat${String(stat)}.value`)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {page === 'enterprise' && <EnterpriseSalesSection />}
      {hasSiteMessage(`${base}.quote`) && (
        <figure className={`${SITE_COLUMN} flex flex-col items-center gap-6 py-20 text-center`}>
          <blockquote className="max-w-4xl text-heading-h3">{read('quote')}</blockquote>
          <figcaption className="flex flex-col">
            <span className="text-label-default">{read('quoteName')}</span>
            <span className="text-body-small text-muted-foreground">{read('quoteRole')}</span>
          </figcaption>
        </figure>
      )}
      {faq.length > 0 && (
        <FaqSection
          eyebrow={t('site.topic.faq.eyebrow')}
          title={t('site.topic.faq.title')}
          items={faq.map((number) => ({
            question: read(`faq${String(number)}.q`),
            answer: read(`faq${String(number)}.a`),
          }))}
        />
      )}
      {hasSiteMessage(`${base}.note.title`) && (
        <section className={`${SITE_COLUMN} py-16`}>
          <div className="flex flex-col items-start gap-3 rounded-2xl border border-border bg-card p-8">
            <Icon name="shield" size={20} className="text-brand" />
            <h2 className="text-heading-h4">{read('note.title')}</h2>
            <p className="text-body-default text-muted-foreground">{read('note.body')}</p>
            {isSitePage('contact') && (
              <SitePageLink page="contact" className="text-label-default text-brand" />
            )}
          </div>
        </section>
      )}
      <SignUpBand />
    </>
  );
}

/**
 * Screen 210: the terms of service, with a table of contents and a draft notice until the
 * legal review (owner's decision).
 *
 * @returns The page's content.
 */
export function SiteTermsPage(): React.JSX.Element {
  const { route } = useSite();
  const { t } = useSiteText();
  const other: SiteLocale = route.locale === 'ar' ? 'en' : 'ar';
  const sections = Array.from({ length: TERMS_SECTIONS }, (_, index) => index + 1);
  return (
    <div className={`${SITE_COLUMN} grid gap-12 py-20 lg:grid-cols-[16rem_1fr]`}>
      <header className="flex flex-col gap-4 lg:col-span-2">
        <h1 className="text-heading-h1">{t('site.terms.title')}</h1>
        <p role="note" className="w-fit rounded-md bg-warning-subtle px-3 py-2 text-body-small">
          {t('site.terms.draft')}
        </p>
      </header>
      <nav
        aria-label={t('site.terms.toc')}
        className="flex flex-col gap-3 lg:sticky lg:top-8 lg:self-start"
      >
        <h2 className="text-label-default">{t('site.terms.toc')}</h2>
        <ol className="flex flex-col gap-2 text-body-small text-muted-foreground">
          {sections.map((number) => (
            <li key={number}>
              <a href={`#section-${String(number)}`} className="hover:text-foreground">
                {t(`site.terms.s${String(number)}.title` as SiteMessageKey)}
              </a>
            </li>
          ))}
        </ol>
        <a
          href={buildSitePath(other, 'terms')}
          hrefLang={other}
          className="text-label-default text-brand"
        >
          {t('site.terms.readOther')}
        </a>
      </nav>
      <div className="flex max-w-3xl flex-col gap-8">
        {sections.map((number) => (
          <section key={number} id={`section-${String(number)}`} className="scroll-mt-8">
            <h2 className="text-heading-h4">
              {t(`site.terms.s${String(number)}.title` as SiteMessageKey)}
            </h2>
            <p className="mt-3 text-body-default text-muted-foreground">
              {t(`site.terms.s${String(number)}.body` as SiteMessageKey)}
            </p>
          </section>
        ))}
      </div>
    </div>
  );
}
