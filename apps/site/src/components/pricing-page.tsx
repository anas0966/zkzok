/**
 * Screen 186, the pricing page (P5-13): the period switch and the plans with their
 * published prices, what every plan includes, the comparison table, the multi-store saving,
 * the questions and the closing band. Prices and limits come from the published plans; the
 * rest is the design's, placeholders included (docs/tasks/P5-13-platform-site.md).
 * @module site
 */
import { Badge, Icon, mergeClassNames } from '@zkzok/ui';
import type { SiteMessageKey } from '../lib/site-messages.ts';
import { calculateYearlySaving, formatPlanPrice, type SitePlan } from '../lib/site-plans.ts';
import { useSite, useSiteText } from './site-context.tsx';
import { CheckLine, PlanCards, SectionHeading, SignUpBand } from './site-sections.tsx';
import { SITE_COLUMN } from './site-shell.tsx';

/**
 * The discount from the third store on, as the design states it. Billing has no such
 * discount yet: it is on the list to settle before launch (task doc, "before launch").
 */
const MULTI_STORE_DISCOUNT_PERCENT = 15;

/** What a comparison cell shows: a mark, a word, a number, or the plan's own limit. */
type CompareCell = 'yes' | 'no' | 'unlimited' | 'standard' | 'higher' | number;

/** A comparison row: its label and either a cell per plan or a limit read from the plans. */
interface CompareRow {
  readonly label: string;
  readonly cells: readonly [CompareCell, CompareCell, CompareCell] | 'staffSeats' | 'locations';
}

/** The comparison table's groups and rows, as the design has them. */
const COMPARE_GROUPS: readonly { readonly group: string; readonly rows: readonly CompareRow[] }[] =
  [
    {
      group: 'sell',
      rows: [
        { label: 'onlineStore', cells: ['yes', 'yes', 'yes'] },
        { label: 'pos', cells: ['no', 'yes', 'yes'] },
        { label: 'languages', cells: [2, 5, 'unlimited'] },
        { label: 'fees', cells: [0, 0, 0] },
      ],
    },
    {
      group: 'operate',
      rows: [
        { label: 'staff', cells: 'staffSeats' },
        { label: 'locations', cells: 'locations' },
        { label: 'stockCounts', cells: ['no', 'yes', 'yes'] },
        { label: 'orderEdits', cells: ['yes', 'yes', 'yes'] },
      ],
    },
    {
      group: 'grow',
      rows: [
        { label: 'reports', cells: ['no', 'yes', 'yes'] },
        { label: 'ai', cells: [200, 2000, 'unlimited'] },
        { label: 'api', cells: ['standard', 'standard', 'higher'] },
      ],
    },
    {
      group: 'support',
      rows: [
        { label: 'chat', cells: ['yes', 'yes', 'yes'] },
        { label: 'phone', cells: ['no', 'yes', 'yes'] },
        { label: 'manager', cells: ['no', 'no', 'yes'] },
      ],
    },
  ];

/** How many lines "every plan includes" has. */
const INCLUDED_COUNT = 12;

/** How many questions the page answers. */
const FAQ_COUNT = 5;

/**
 * Reads a comparison row's cells, taking a limit from the plans where the row says so.
 *
 * @param row - The row.
 * @param plans - The plans, cheapest first.
 * @returns A cell per plan.
 */
export function listCompareCells(row: CompareRow, plans: readonly SitePlan[]): CompareCell[] {
  if (typeof row.cells !== 'string') return [...row.cells];
  const limit = row.cells;
  return plans.map((plan) => plan[limit] ?? 'unlimited');
}

/**
 * One comparison cell.
 *
 * @param props - The cell and whether it is a percentage row.
 * @param props.cell - What it shows.
 * @param props.percent - Whether a number is a percentage.
 * @returns The cell's content.
 */
function CompareValue({
  cell,
  percent,
}: {
  readonly cell: CompareCell;
  readonly percent: boolean;
}): React.JSX.Element {
  const { t, formatNumber } = useSiteText();
  if (cell === 'yes') {
    return (
      <>
        <Icon name="check" size={16} className="inline text-brand" />
        <span className="sr-only">{t('site.pricing.compare.included')}</span>
      </>
    );
  }
  if (cell === 'no') {
    return (
      <>
        <span aria-hidden="true">—</span>
        <span className="sr-only">{t('site.pricing.compare.notIncluded')}</span>
      </>
    );
  }
  if (typeof cell === 'number') {
    return <>{percent ? formatNumber(cell / 100, { style: 'percent' }) : formatNumber(cell)}</>;
  }
  return <>{t(`site.pricing.compare.${cell}` as SiteMessageKey)}</>;
}

/**
 * The hero with the period switch: two radio buttons that the stylesheet reads, yearly first
 * as the design has it.
 *
 * @returns The hero.
 */
function PricingHero(): React.JSX.Element {
  const { plans } = useSite();
  const { t } = useSiteText();
  const saving = calculateYearlySaving(plans);
  return (
    <section className={`${SITE_COLUMN} flex flex-col items-center gap-6 pt-20 pb-12 text-center`}>
      <p className="inline-flex items-center gap-2 rounded-full bg-brand-subtle px-3 py-1.5 text-label-small text-brand">
        <Icon name="store" size={14} />
        {t('site.pricing.page.eyebrow')}
      </p>
      <h1 className="max-w-4xl text-heading-h1 md:text-display-large">
        {t('site.pricing.page.title')}
      </h1>
      <p className="max-w-2xl text-body-large text-muted-foreground">
        {t('site.pricing.page.lede')}
      </p>
      <fieldset className="flex gap-1 rounded-lg bg-muted p-1">
        <legend className="sr-only">{t('site.pricing.period')}</legend>
        {(['monthly', 'yearly'] as const).map((period) => (
          <label
            key={period}
            className="flex cursor-pointer items-center gap-2 rounded-md px-3.5 py-1.5 text-label-default has-checked:bg-background has-checked:shadow-xs has-focus-visible:ring-2 has-focus-visible:ring-ring"
          >
            <input
              type="radio"
              name="period"
              value={period}
              defaultChecked={period === 'yearly'}
              className="sr-only"
            />
            {t(`site.pricing.period.${period}`)}
            {period === 'yearly' && saving > 0 && (
              <Badge variant="success">{t('site.pricing.period.save', { percent: saving })}</Badge>
            )}
          </label>
        ))}
      </fieldset>
    </section>
  );
}

/**
 * The comparison table.
 *
 * @returns The section.
 */
function PricingCompare(): React.JSX.Element {
  const { plans } = useSite();
  const { t } = useSiteText();
  return (
    <section className="bg-muted py-24">
      <div className={`${SITE_COLUMN} flex flex-col gap-12`}>
        <SectionHeading
          centered
          eyebrow={t('site.pricing.compare.eyebrow')}
          title={t('site.pricing.compare.title')}
        />
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[640px] border-collapse text-body-default">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="px-6 py-3 text-start">
                  <span className="sr-only">{t('site.pricing.compare.feature')}</span>
                </th>
                {plans.map((plan) => (
                  <th key={plan.id} scope="col" className="px-6 py-3 text-center text-heading-h5">
                    {t(`site.plan.${plan.id}` as SiteMessageKey)}
                  </th>
                ))}
              </tr>
            </thead>
            {COMPARE_GROUPS.map(({ group, rows }) => (
              <tbody key={group}>
                <tr className="border-b border-border bg-muted">
                  <th
                    colSpan={plans.length + 1}
                    scope="colgroup"
                    className="px-6 py-3 text-start text-label-default"
                  >
                    {t(`site.pricing.compare.group.${group}` as SiteMessageKey)}
                  </th>
                </tr>
                {rows.map((row) => (
                  <tr key={row.label} className="border-b border-border last:border-0">
                    <th scope="row" className="px-6 py-3 text-start font-normal">
                      {t(`site.pricing.compare.${row.label}` as SiteMessageKey)}
                    </th>
                    {listCompareCells(row, plans).map((cell, index) => (
                      <td key={plans[index]?.id ?? index} className="px-6 py-3 text-center">
                        <CompareValue cell={cell} percent={row.label === 'fees'} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </div>
    </section>
  );
}

/**
 * The multi-store saving with a sample estimate: three stores on the middle plan, the third
 * one discounted.
 *
 * @returns The section, or nothing without the middle plan.
 */
function PricingSavings(): React.JSX.Element | null {
  const { plans } = useSite();
  const { t } = useSiteText();
  const pro = plans.find((plan) => plan.id === 'pro');
  if (!pro) return null;
  const plan = t('site.plan.pro');
  const discounted = Math.round((pro.monthlyCents * (100 - MULTI_STORE_DISCOUNT_PERCENT)) / 100);
  const total = pro.monthlyCents * 2 + discounted;
  const stores = [
    { name: 'Urban Threads', detail: plan, cents: pro.monthlyCents },
    { name: 'Home Goods', detail: plan, cents: pro.monthlyCents },
    {
      name: 'Outlet KSA',
      detail: t('site.pricing.savings.discounted', {
        plan,
        percent: MULTI_STORE_DISCOUNT_PERCENT,
      }),
      cents: discounted,
    },
  ];
  return (
    <section className={`${SITE_COLUMN} py-24`}>
      <div className="grid items-center gap-10 rounded-2xl bg-brand-subtle p-8 md:p-12 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <p className="text-display-eyebrow text-brand">{t('site.pricing.savings.eyebrow')}</p>
          <h2 className="text-heading-h2">
            {t('site.pricing.savings.title', { percent: MULTI_STORE_DISCOUNT_PERCENT })}
          </h2>
          <p className="text-body-large text-muted-foreground">
            {t('site.pricing.savings.body', {
              plan,
              total: formatPlanPrice(total),
              full: formatPlanPrice(pro.monthlyCents * 3),
            })}
          </p>
        </div>
        <figure className="rounded-xl border border-border bg-card p-4 shadow-md">
          <figcaption className="px-2 pb-2 text-body-small text-muted-foreground">
            {t('site.pricing.savings.estimate')}
          </figcaption>
          <ul className="flex flex-col">
            {stores.map((store) => (
              <li key={store.name} className="flex items-center gap-3 rounded-lg px-2 py-3">
                <span className="grid size-9 place-items-center rounded-md bg-muted">
                  <Icon name="store" size={16} />
                </span>
                <span className="flex flex-1 flex-col">
                  <span className="text-label-default" dir="ltr">
                    {store.name}
                  </span>
                  <span className="text-body-small text-muted-foreground">{store.detail}</span>
                </span>
                <span className="text-label-default" dir="ltr">
                  {formatPlanPrice(store.cents)}
                </span>
              </li>
            ))}
          </ul>
          <p className="flex items-center gap-3 border-t border-border px-2 pt-3">
            <span className="grid size-9 place-items-center rounded-md bg-muted">
              <Icon name="dollar" size={16} />
            </span>
            <span className="flex flex-1 flex-col">
              <span className="text-label-default">{t('site.pricing.savings.total')}</span>
              <span className="text-body-small text-muted-foreground">
                {t('site.pricing.savings.stores', { count: stores.length })}
              </span>
            </span>
            <span className="text-label-default" dir="ltr">
              {formatPlanPrice(total)}
            </span>
          </p>
        </figure>
      </div>
    </section>
  );
}

/**
 * The questions, each opening on its own (`details`, no script); the first one open.
 *
 * @returns The section.
 */
function PricingFaq(): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <section className={mergeClassNames(SITE_COLUMN, 'flex max-w-4xl flex-col gap-10 pb-12')}>
      <SectionHeading
        centered
        eyebrow={t('site.pricing.faq.eyebrow')}
        title={t('site.pricing.faq.title')}
      />
      <div className="flex flex-col">
        {Array.from({ length: FAQ_COUNT }, (_, index) => index + 1).map((number) => (
          <details key={number} open={number === 1} className="group border-b border-border py-5">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-heading-h5">
              {t(`site.pricing.faq.q${String(number)}` as SiteMessageKey)}
              <Icon name="plus" size={18} className="shrink-0 group-open:hidden" />
              <Icon name="minus" size={18} className="hidden shrink-0 group-open:block" />
            </summary>
            <p className="mt-3 text-body-default text-muted-foreground">
              {t(`site.pricing.faq.a${String(number)}` as SiteMessageKey)}
            </p>
          </details>
        ))}
      </div>
    </section>
  );
}

/**
 * Screen 186.
 *
 * @returns The page's content.
 */
export function SitePricingPage(): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <>
      <div className="pricing-periods">
        <PricingHero />
        <div className={mergeClassNames(SITE_COLUMN, 'max-w-5xl')}>
          <PlanCards variant="pricing" />
        </div>
      </div>
      <section className={`${SITE_COLUMN} flex flex-col gap-10 py-24`}>
        <h2 className="text-center text-heading-h2">{t('site.pricing.included.title')}</h2>
        <ul className="grid gap-x-6 gap-y-3 text-body-default sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: INCLUDED_COUNT }, (_, index) => index + 1).map((number) => (
            <CheckLine key={number}>
              {t(`site.pricing.included.${String(number)}` as SiteMessageKey)}
            </CheckLine>
          ))}
        </ul>
      </section>
      <PricingCompare />
      <PricingSavings />
      <PricingFaq />
      <SignUpBand />
    </>
  );
}
