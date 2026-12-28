/**
 * The content of the store's messages (P4-09; emails 167–168): from an order's facts, the
 * email (subject, text and HTML in the shared layout) and the short text WhatsApp and SMS
 * carry, in the order's language, with the merchant's texts where written. Staff alerts the
 * same way, in the store's language. Pure: no database, no sending.
 * @module messages
 */
import { formatRegionName, type SupportedLocale } from '@zkzok/i18n';
import { renderEmailDocument, type EmailBlock } from '../mail/index.ts';
import {
  readMessageText,
  renderMessageText,
  type CustomerMessage,
  type MessageCatalog,
  type MessageTexts,
  type StaffAlert,
} from '../notifications/index.ts';
import { type StoreCurrency } from '../stores/index.ts';
import { formatMinorAmount } from '../stores/money.ts';
import { readRegionName } from '../stores/regions.ts';

/** An order as its messages tell it. */
export interface OrderMessageOrder {
  readonly number: number;
  readonly currency: string;
  readonly paymentMethod: string;
  readonly shippingAddress: {
    readonly firstName: string;
    readonly lastName: string;
    readonly address1: string;
    readonly address2: string | null;
    readonly city: string;
    readonly region: string | null;
    readonly country: string;
  };
  readonly shippingRate: { readonly name: string };
  readonly lines: readonly {
    readonly productTitle: string;
    readonly variantTitle: string | null;
    readonly quantity: number;
    readonly lineTotal: number;
  }[];
  readonly totals: {
    readonly subtotal: number;
    readonly shipping: number;
    readonly codFee: number;
    readonly tax: number;
    readonly taxIncluded: boolean;
    readonly total: number;
  };
}

/** What a customer message is about besides the order. */
export interface OrderMessageFacts {
  readonly storeName: string;
  /** The order's page on the storefront (its tracking link). */
  readonly orderUrl: string;
  readonly locale: SupportedLocale;
  readonly order: OrderMessageOrder;
  /** The shipment a shipping update is about. */
  readonly shipment?: {
    readonly carrier: string | null;
    readonly trackingNumber: string | null;
    /** Where the customer follows it at the carrier, for a label bought there (P5-08). */
    readonly trackingUrl?: string | null | undefined;
  };
  /** The amount a refund message is about, in minor units. */
  readonly refundAmount?: number;
}

/** A rendered email. */
export interface RenderedMessageEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/**
 * Formats an order's amount in its currency.
 *
 * @param locale - The language.
 * @param amount - Minor units.
 * @param currency - The order's currency.
 * @returns The amount, e.g. `‏54.000 د.أ.‏`.
 */
function formatOrderAmount(locale: SupportedLocale, amount: number, currency: string): string {
  return formatMinorAmount(locale, amount, currency as StoreCurrency);
}

/**
 * Builds the values a customer message's texts may use.
 *
 * @param facts - The order and what the message is about.
 * @returns The values by variable.
 */
export function buildMessageValues(facts: OrderMessageFacts): Record<string, string> {
  const { order, locale } = facts;
  return {
    customer_name: order.shippingAddress.firstName,
    order_number: String(order.number),
    store_name: facts.storeName,
    carrier: facts.shipment?.carrier ?? '',
    tracking_number: facts.shipment?.trackingNumber ?? '',
    tracking_url: facts.shipment?.trackingUrl ?? '',
    refund_amount:
      facts.refundAmount === undefined
        ? ''
        : formatOrderAmount(locale, facts.refundAmount, order.currency),
    order_url: facts.orderUrl,
  };
}

/**
 * Lays out an order's lines, amounts, delivery and payment as email blocks.
 *
 * @param facts - The order.
 * @param t - Reads a catalog text, filled.
 * @returns The blocks.
 */
function buildOrderBlocks(
  facts: OrderMessageFacts,
  t: (key: keyof MessageCatalog, values?: Record<string, string>) => string,
): EmailBlock[] {
  const { order, locale } = facts;
  const formatAmount = (amount: number) => formatOrderAmount(locale, amount, order.currency);
  const address = order.shippingAddress;
  const totals = [
    { label: t('label.subtotal'), value: formatAmount(order.totals.subtotal) },
    {
      label: t('label.shipping', { rate: order.shippingRate.name }),
      value: formatAmount(order.totals.shipping),
    },
    ...(order.totals.codFee > 0
      ? [{ label: t('label.codFee'), value: formatAmount(order.totals.codFee) }]
      : []),
    ...(order.totals.tax > 0
      ? [
          {
            label: t(order.totals.taxIncluded ? 'label.taxIncluded' : 'label.tax'),
            value: formatAmount(order.totals.tax),
          },
        ]
      : []),
    ...(facts.refundAmount === undefined
      ? []
      : [{ label: t('label.refunded'), value: formatAmount(facts.refundAmount) }]),
    { label: t('label.total'), value: formatAmount(order.totals.total) },
  ];
  const separator = locale === 'ar' ? '، ' : ', ';
  return [
    {
      type: 'items',
      items: order.lines.map((line) => ({
        title: line.productTitle,
        detail: [line.variantTitle, t('label.quantity', { quantity: String(line.quantity) })]
          .filter(Boolean)
          .join(' · '),
        amount: formatAmount(line.lineTotal),
      })),
    },
    { type: 'rows', rows: totals, strongLast: true },
    {
      type: 'rows',
      rows: [
        {
          label: t('label.deliverTo'),
          value: [
            `${address.firstName} ${address.lastName}`.trim(),
            [address.address1, address.address2].filter(Boolean).join(separator),
            [
              address.city,
              address.region ? (readRegionName(address.region, locale) ?? address.region) : null,
              formatRegionName(locale, address.country),
            ]
              .filter(Boolean)
              .join(separator),
          ].join(' — '),
        },
        {
          label: t('label.payment'),
          value: t(order.paymentMethod === 'cod' ? 'payment.cod' : 'payment.bank_transfer'),
        },
      ],
    },
  ];
}

/**
 * Renders a customer message's email (167, 168…): the store and order number, the heading
 * and paragraph (the merchant's where written), the button to the order's page, the shipment
 * for a shipping update, the lines, amounts, delivery and payment, and the footer.
 *
 * @param message - The message.
 * @param facts - The order and what the message is about.
 * @param texts - The merchant's texts in the order's language.
 * @returns The email.
 * @see renderEmailDocument - the shared layout.
 */
export function renderOrderMessageEmail(
  message: CustomerMessage,
  facts: OrderMessageFacts,
  texts: MessageTexts,
): RenderedMessageEmail {
  const values = buildMessageValues(facts);
  const t = (key: keyof MessageCatalog, extra: Record<string, string> = {}) =>
    renderMessageText(readMessageText(key, facts.locale), { ...values, ...extra });
  const readWrittenText = (field: 'subject' | 'heading' | 'body') =>
    renderMessageText(readMessageText(`${message}.${field}`, facts.locale, texts[field]), values);
  const blocks: EmailBlock[] = [
    { type: 'note', text: `${facts.storeName} · ${t('label.orderNumber')}` },
    { type: 'heading', text: readWrittenText('heading') },
    { type: 'paragraph', text: readWrittenText('body') },
    { type: 'button', label: t('label.viewOrder'), url: facts.orderUrl },
    ...(message === 'shippingUpdate' && facts.shipment
      ? [
          {
            type: 'rows' as const,
            rows: [
              ...(facts.shipment.carrier
                ? [{ label: t('label.carrier'), value: facts.shipment.carrier }]
                : []),
              ...(facts.shipment.trackingNumber
                ? [{ label: t('label.trackingNumber'), value: facts.shipment.trackingNumber }]
                : []),
            ],
          },
          ...(facts.shipment.trackingUrl
            ? [
                {
                  type: 'button' as const,
                  label: t('label.trackShipment'),
                  url: facts.shipment.trackingUrl,
                },
              ]
            : []),
        ]
      : []),
    ...buildOrderBlocks(facts, t),
    { type: 'note', text: t('footer') },
  ];
  return { subject: readWrittenText('subject'), ...renderEmailDocument(blocks, facts.locale) };
}

/**
 * Writes a customer message's short text: the SMS itself, and what the local WhatsApp inbox
 * shows (Meta's approved template carries the same facts as its variables).
 *
 * @param message - The message.
 * @param facts - The order and what the message is about.
 * @returns The text.
 */
export function buildOrderMessageText(message: CustomerMessage, facts: OrderMessageFacts): string {
  return renderMessageText(readMessageText(`${message}.short`, facts.locale), {
    ...buildMessageValues(facts),
  });
}

/** What a staff alert is about. */
export interface StaffAlertFacts {
  readonly storeName: string;
  readonly locale: SupportedLocale;
  /** The admin's page the alert opens. */
  readonly adminUrl: string;
  /** The alert's values (`order_number`, `order_total`, `product_title`, `available`…). */
  readonly values: Readonly<Record<string, string>>;
}

/**
 * Renders a staff alert's email: the heading, the line, the button to the admin, and the
 * footer saying how to stop it.
 *
 * @param alert - The alert.
 * @param facts - The store, the language, the admin's page and the values.
 * @returns The email.
 */
export function renderStaffAlertEmail(
  alert: StaffAlert,
  facts: StaffAlertFacts,
): RenderedMessageEmail {
  const values = { ...facts.values, store_name: facts.storeName };
  const t = (key: keyof MessageCatalog) =>
    renderMessageText(readMessageText(key, facts.locale), values);
  const blocks: EmailBlock[] = [
    { type: 'note', text: facts.storeName },
    { type: 'heading', text: t(`${alert}.heading`) },
    { type: 'paragraph', text: t(`${alert}.body`) },
    { type: 'button', label: t(`${alert}.action`), url: facts.adminUrl },
    { type: 'note', text: t('staffFooter') },
  ];
  return { subject: t(`${alert}.subject`), ...renderEmailDocument(blocks, facts.locale) };
}

/** What a cart reminder tells (email 170). */
export interface CartReminderFacts {
  readonly storeName: string;
  readonly locale: SupportedLocale;
  readonly customerName: string;
  /** The link that brings the cart back. */
  readonly cartUrl: string;
  /** The link that stops the store's cart reminders for this shopper. */
  readonly unsubscribeUrl: string;
  /** The cart's lines, formatted. */
  readonly items: readonly {
    readonly title: string;
    readonly detail: string;
    readonly amount: string;
  }[];
  /** The cart's subtotal, formatted. */
  readonly subtotal: string;
}

/**
 * Builds the values a cart reminder's texts may use.
 *
 * @param facts - The reminder.
 * @returns The values by variable.
 */
function buildCartReminderValues(facts: CartReminderFacts): Record<string, string> {
  return {
    customer_name: facts.customerName,
    store_name: facts.storeName,
    cart_url: facts.cartUrl,
  };
}

/**
 * Renders a cart reminder's email (170): the store, the heading and paragraph (the
 * merchant's where written), the cart's lines and subtotal, the button back to the cart, and
 * the footer with the link that stops these reminders.
 *
 * @param facts - The reminder.
 * @param texts - The merchant's texts in the shopper's language.
 * @returns The email.
 * @see renderEmailDocument - the shared layout.
 */
export function renderCartReminderEmail(
  facts: CartReminderFacts,
  texts: MessageTexts,
): RenderedMessageEmail {
  const values = buildCartReminderValues(facts);
  const t = (key: keyof MessageCatalog) =>
    renderMessageText(readMessageText(key, facts.locale), values);
  const readWrittenText = (field: 'subject' | 'heading' | 'body') =>
    renderMessageText(
      readMessageText(`abandonedCheckout.${field}`, facts.locale, texts[field]),
      values,
    );
  const blocks: EmailBlock[] = [
    { type: 'note', text: facts.storeName },
    { type: 'heading', text: readWrittenText('heading') },
    { type: 'paragraph', text: readWrittenText('body') },
    { type: 'items', items: facts.items },
    { type: 'rows', rows: [{ label: t('label.subtotal'), value: facts.subtotal }] },
    { type: 'button', label: t('label.returnToCart'), url: facts.cartUrl },
    { type: 'note', text: t('cartFooter') },
    { type: 'link', label: t('label.unsubscribeCart'), url: facts.unsubscribeUrl },
  ];
  return { subject: readWrittenText('subject'), ...renderEmailDocument(blocks, facts.locale) };
}

/**
 * Writes a cart reminder's short text, for SMS and the local WhatsApp inbox.
 *
 * @param facts - The reminder.
 * @returns The text.
 */
export function buildCartReminderText(facts: CartReminderFacts): string {
  return renderMessageText(
    readMessageText('abandonedCheckout.short', facts.locale),
    buildCartReminderValues(facts),
  );
}
