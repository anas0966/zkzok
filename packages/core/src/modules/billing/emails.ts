/**
 * The billing emails (P5-12) in the store's language: the receipt (screen 173) once an invoice
 * is paid, a payment that failed and failed again, a store closed for an unpaid invoice, and a
 * trial that ended without a plan. Each leads to the store's billing page.
 * @module billing
 */
import { createTranslator, formatDate, type SupportedLocale } from '@zkzok/i18n';
import { renderEmailDocument, type EmailBlock } from '../mail/index.ts';
import { formatMinorAmount } from '../stores/money.ts';
import type { BillingNotice } from '../../billing-gateway.ts';
import ar from './messages/ar.json' with { type: 'json' };
import en from './messages/en.json' with { type: 'json' };

/** Billing email catalogs; English is the reference. */
export type BillingEmailCatalog = typeof en;

/** Catalogs per language, checked for parity by the tests. */
export const BILLING_EMAIL_CATALOGS: Readonly<Record<SupportedLocale, BillingEmailCatalog>> = {
  en,
  ar,
};

/** What a billing email says. */
export interface BillingEmail {
  readonly kind: BillingNotice['kind'];
  readonly storeName: string;
  /** The store's billing page in the admin. */
  readonly billingUrl: string;
  /** The invoice the notice is about, when there is one. */
  readonly invoice: {
    readonly number: string;
    readonly totalCents: number;
    readonly periodStart: Date;
    readonly periodEnd: Date;
    readonly lines: readonly {
      readonly kind: 'plan' | 'app' | 'proration' | 'credit';
      readonly details: Readonly<Record<string, string>>;
      readonly amountCents: number;
    }[];
  } | null;
  /** The plan the store is on. */
  readonly planId: string;
  /** The card that paid, for the receipt. */
  readonly card: { readonly brand: string; readonly last4: string } | null;
  /** When the next bill comes, for the receipt. */
  readonly nextBillAt: Date | null;
}

/** A rendered email, ready for `Mailer.sendMail`. */
export interface RenderedBillingEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/** The plans the emails name. */
const PLAN_NAMES = ['basic', 'pro', 'advanced', 'pause'] as const;

/**
 * Renders a billing email in a language.
 *
 * @param email - The notice, the store, its invoice and card.
 * @param locale - The store's language.
 * @returns Subject, plain text and HTML.
 * @see renderEmailDocument - the shared layout.
 * @see createBillingEmailConsumer - sends it.
 */
export function renderBillingEmail(
  email: BillingEmail,
  locale: SupportedLocale,
): RenderedBillingEmail {
  const t = createTranslator(locale, BILLING_EMAIL_CATALOGS[locale]);
  const formatUsd = (cents: number) => formatMinorAmount(locale, cents, 'USD');
  const formatDay = (date: Date) => formatDate(locale, date, { dateStyle: 'medium' });
  const readPlanName = (planId: string | undefined) =>
    PLAN_NAMES.find((plan) => plan === planId)
      ? t(`email.plan.${planId as (typeof PLAN_NAMES)[number]}`)
      : (planId ?? '');
  const store = email.storeName;
  const invoice = email.invoice;
  const facts = {
    store,
    amount: invoice ? formatUsd(invoice.totalCents) : '',
    number: invoice?.number ?? '',
  };
  const footer: EmailBlock[] = [{ type: 'note', text: t('email.footer') }];
  if (email.kind === 'paid' && invoice) {
    const lines = invoice.lines.map((line) => ({
      label:
        line.kind === 'plan'
          ? t('email.line.plan', {
              plan: readPlanName(line.details['plan']),
              start: formatDay(invoice.periodStart),
              end: formatDay(invoice.periodEnd),
            })
          : line.kind === 'proration'
            ? t('email.line.proration', { plan: readPlanName(line.details['plan']) })
            : line.kind === 'credit'
              ? t('email.line.credit')
              : t('email.line.app', { name: line.details['name'] ?? '' }),
      value: formatUsd(line.amountCents),
    }));
    const blocks: EmailBlock[] = [
      { type: 'heading', text: t('email.paid.heading') },
      { type: 'paragraph', text: t('email.paid.intro', { store }) },
      {
        type: 'rows',
        rows: [...lines, { label: t('email.paid.total'), value: formatUsd(invoice.totalCents) }],
        strongLast: true,
      },
      {
        type: 'rows',
        rows: [
          { label: t('email.paid.invoice'), value: invoice.number },
          ...(email.card
            ? [
                {
                  label: t('email.paid.paidWith'),
                  value: t('email.paid.card', {
                    brand: email.card.brand.toUpperCase(),
                    last4: email.card.last4,
                  }),
                },
              ]
            : []),
          ...(email.nextBillAt
            ? [{ label: t('email.paid.nextBill'), value: formatDay(email.nextBillAt) }]
            : []),
        ],
      },
      { type: 'button', label: t('email.viewBilling'), url: email.billingUrl },
      ...footer,
    ];
    return {
      subject: t('email.paid.subject', { store, plan: readPlanName(email.planId) }),
      ...renderEmailDocument(blocks, locale),
    };
  }
  const kind = email.kind === 'paid' ? 'failed' : email.kind;
  const blocks: EmailBlock[] = [
    { type: 'heading', text: t(`email.${kind}.heading`, facts) },
    { type: 'paragraph', text: t(`email.${kind}.body`, facts) },
    {
      type: 'button',
      label: kind === 'trialEnded' ? t('email.choosePlan') : t('email.payNow'),
      url: email.billingUrl,
    },
    ...footer,
  ];
  return { subject: t(`email.${kind}.subject`, facts), ...renderEmailDocument(blocks, locale) };
}
