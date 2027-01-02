/**
 * Sections several site pages share (P5-13): a section's heading, the plan cards with their
 * published prices (185, 186), and the closing sign-up band.
 * @module site
 */
import { Badge, Button, Icon, mergeClassNames } from '@zkzok/ui';
import type { ReactNode } from 'react';
import { hasSiteMessage, type SiteMessageKey } from '../lib/site-messages.ts';
import { calculateMonthlyOfYearly, formatPlanPrice, type SitePlan } from '../lib/site-plans.ts';
import { isSitePage } from '../lib/site-routes.ts';
import { useSite, useSiteText } from './site-context.tsx';
import { SITE_COLUMN, SitePageLink } from './site-shell.tsx';

/**
 * A section's small label, title and lead, centred or at the start.
 *
 * @param props - The texts and the alignment.
 * @param props.eyebrow - The small label above.
 * @param props.title - The title.
 * @param props.lede - The lead under it.
 * @param props.centered - Whether it is centred.
 * @param props.level - The heading level (2 by default).
 * @returns The heading.
 */
export function SectionHeading({
  eyebrow,
  title,
  lede,
  centered = false,
  level = 2,
}: {
  readonly eyebrow?: string;
  readonly title: string;
  readonly lede?: string;
  readonly centered?: boolean;
  readonly level?: 1 | 2;
}): React.JSX.Element {
  const Heading = level === 1 ? 'h1' : 'h2';
  return (
    <div className={mergeClassNames('flex flex-col gap-3', centered && 'items-center text-center')}>
      {eyebrow && <p className="text-display-eyebrow text-brand">{eyebrow}</p>}
      <Heading className="text-heading-h2 md:text-display-medium">{title}</Heading>
      {lede && <p className="max-w-2xl text-body-large text-muted-foreground">{lede}</p>}
    </div>
  );
}

/**
 * A list line with a check mark.
 *
 * @param props - The line.
 * @param props.children - Its text.
 * @returns The line.
 */
export function CheckLine({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return (
    <li className="flex items-start gap-2.5">
      <Icon name="check" size={16} className="mt-0.5 shrink-0 text-brand" />
      <span>{children}</span>
    </li>
  );
}

/** Where plan cards stand: the home page shows the monthly price, the pricing page both. */
export type PlanCardsVariant = 'home' | 'pricing';

/**
 * One plan's card: name, published price, who it is for, a sign-up button, and what it
 * includes. Each price carries `data-plan-price`, so the browser can refresh it from the API
 * (`lib/plan-prices.ts`); on the pricing page both periods are drawn and the period switch
 * shows one (`styles/site.css`).
 *
 * @param props - The plan and where it stands.
 * @param props.plan - The plan as published.
 * @param props.variant - Home or pricing page.
 * @returns The card.
 */
function PlanCard({
  plan,
  variant,
}: {
  readonly plan: SitePlan;
  readonly variant: PlanCardsVariant;
}): React.JSX.Element {
  const { appUrl } = useSite();
  const { t } = useSiteText();
  const popular = plan.id === 'pro';
  const name = t(`site.plan.${plan.id}` as SiteMessageKey);
  return (
    <li
      className={mergeClassNames(
        'flex flex-col gap-5 rounded-xl border bg-card p-6',
        popular ? 'border-2 border-brand' : 'border-border',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-heading-h5">{name}</h3>
        {popular && <Badge variant="default">{t('site.pricing.popular')}</Badge>}
      </div>
      {(variant === 'pricing' ? (['yearly', 'monthly'] as const) : (['monthly'] as const)).map(
        (period) => (
          <p
            key={period}
            className="flex flex-wrap items-baseline gap-1.5"
            data-period-price={period}
          >
            <span
              className="text-display-medium"
              dir="ltr"
              data-plan-price={plan.id}
              data-plan-period={period}
            >
              {formatPlanPrice(
                period === 'yearly' ? calculateMonthlyOfYearly(plan) : plan.monthlyCents,
              )}
            </span>
            <span className="text-body-small text-muted-foreground">
              {t(period === 'yearly' ? 'site.pricing.perMonthYearly' : 'site.pricing.perMonth')}
            </span>
          </p>
        ),
      )}
      <p className="-mt-3 text-body-small text-muted-foreground">
        {t(`site.plan.${plan.id}.for` as SiteMessageKey)}
      </p>
      <Button asChild variant={popular ? 'brand' : 'outline'}>
        <a href={`${appUrl}/sign-up?plan=${plan.id}`}>
          {popular ? t('site.nav.startTrial') : t('site.pricing.choose', { plan: name })}
        </a>
      </Button>
      <ul className="flex flex-col gap-3 border-t border-border pt-5 text-body-default">
        <CheckLine>{t(`site.plan.${plan.id}.feature1` as SiteMessageKey)}</CheckLine>
        <CheckLine>{t(readPlanFeatureKey(plan, variant))}</CheckLine>
        <CheckLine>
          {plan.staffSeats === null
            ? t('site.plan.staffUnlimited')
            : t('site.plan.staff', { count: plan.staffSeats })}
        </CheckLine>
        <CheckLine>{t(`site.plan.${plan.id}.feature3` as SiteMessageKey)}</CheckLine>
      </ul>
    </li>
  );
}

/**
 * Chooses a plan's second line: the pricing page words some plans differently (the design's
 * `pricingFeature2`), the home page uses the short form.
 *
 * @param plan - The plan.
 * @param variant - Home or pricing page.
 * @returns The message key.
 */
export function readPlanFeatureKey(plan: SitePlan, variant: PlanCardsVariant): SiteMessageKey {
  const pricingKey = `site.plan.${plan.id}.pricingFeature2`;
  return variant === 'pricing' && hasSiteMessage(pricingKey)
    ? pricingKey
    : (`site.plan.${plan.id}.feature2` as SiteMessageKey);
}

/**
 * The three plans side by side (one column on a phone).
 *
 * @param props - Where they stand.
 * @param props.variant - Home (monthly) or pricing page (both periods); home by default.
 * @returns The cards.
 */
export function PlanCards({
  variant = 'home',
}: {
  readonly variant?: PlanCardsVariant;
}): React.JSX.Element {
  const { plans } = useSite();
  return (
    <ul className="grid gap-5 md:grid-cols-3">
      {plans.map((plan) => (
        <PlanCard key={plan.id} plan={plan} variant={variant} />
      ))}
    </ul>
  );
}

/**
 * The closing band: "your next store is 10 minutes away", with sign-up and, once the page
 * exists, a link to sales.
 *
 * @returns The band.
 */
export function SignUpBand(): React.JSX.Element {
  const { appUrl, plans } = useSite();
  const { t } = useSiteText();
  const trialDays = plans[0]?.trialDays ?? 0;
  return (
    <section className={`${SITE_COLUMN} py-24`}>
      <div className="flex flex-col items-center gap-5 rounded-2xl bg-brand-subtle px-6 py-16 text-center">
        <h2 className="text-heading-h2 md:text-display-medium">{t('site.cta.title')}</h2>
        <p className="max-w-2xl text-body-large text-muted-foreground">
          {t('site.cta.body', { days: trialDays })}
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <Button asChild variant="brand">
            <a href={`${appUrl}/sign-up`}>
              <Icon name="arrowR" />
              {t('site.nav.startTrial')}
            </a>
          </Button>
          {isSitePage('contact') && (
            <Button asChild variant="outline">
              <SitePageLink page="contact" />
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * Questions and answers, each opening on its own (`details`, no script); the first open.
 *
 * @param props - The heading and the questions.
 * @param props.eyebrow - The small label above.
 * @param props.title - The title.
 * @param props.items - The questions with their answers.
 * @returns The section.
 */
export function FaqSection({
  eyebrow,
  title,
  items,
}: {
  readonly eyebrow: string;
  readonly title: string;
  readonly items: readonly { readonly question: string; readonly answer: string }[];
}): React.JSX.Element {
  return (
    <section className={mergeClassNames(SITE_COLUMN, 'flex max-w-4xl flex-col gap-10 py-12')}>
      <SectionHeading centered eyebrow={eyebrow} title={title} />
      <div className="flex flex-col">
        {items.map((item, index) => (
          <details
            key={item.question}
            open={index === 0}
            className="group border-b border-border py-5"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-heading-h5">
              {item.question}
              <Icon name="plus" size={18} className="shrink-0 group-open:hidden" />
              <Icon name="minus" size={18} className="hidden shrink-0 group-open:block" />
            </summary>
            <p className="mt-3 text-body-default text-muted-foreground">{item.answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

/** The merchants' names in the logo rows (the design's placeholders). */
const LOGO_KEYS = [
  'site.logos.olive',
  'site.logos.bayt',
  'site.logos.mazaj',
  'site.logos.nuqta',
  'site.logos.odeh',
  'site.logos.souq',
] as const satisfies readonly SiteMessageKey[];

/**
 * A row of merchants' names under a small heading (185, 196).
 *
 * @param props - The heading.
 * @param props.title - The heading's text.
 * @returns The row.
 */
export function LogoRow({ title }: { readonly title: string }): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <section className={`${SITE_COLUMN} flex flex-col items-center gap-6 py-16`}>
      <h2 className="text-body-small text-muted-foreground">{title}</h2>
      <ul className="flex flex-wrap justify-center gap-x-12 gap-y-4 text-heading-h5 text-muted-foreground">
        {LOGO_KEYS.map((key) => (
          <li key={key}>{t(key)}</li>
        ))}
      </ul>
    </section>
  );
}
