/**
 * The preview of a store message (P4-09; screen 47's edit dialog): the email as a shopper
 * would get it for a sample order, with the texts being written, in a language — so the
 * merchant sees the result before saving. Needs "settings: view".
 * @module messages
 */
import type { SupportedLocale } from '@zkzok/i18n';
import type { DatabaseClient } from '@zkzok/db';
import {
  CUSTOMER_MESSAGES,
  NotificationSettingsError,
  parseMessageTexts,
  type CustomerMessage,
  type MessageTexts,
} from '../notifications/index.ts';
import { resolveStoreAreaScope } from '../permissions/index.ts';
import { formatMinorAmount } from '../stores/money.ts';
import {
  renderCartReminderEmail,
  renderOrderMessageEmail,
  type RenderedMessageEmail,
} from './content.ts';

/**
 * Renders a store message for a sample order with the texts given (empty parts keep the
 * platform's).
 *
 * @param client - The database client.
 * @param userId - Who asks (settings: view).
 * @param storeId - The store.
 * @param message - The message.
 * @param locale - The language shown.
 * @param texts - The texts being written.
 * @returns The email.
 * @throws NotificationSettingsError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`; `VALIDATION`
 *   naming the message or the text's part.
 * @see renderOrderMessageEmail - the same rendering as the sent email.
 */
export async function renderStoreMessagePreview(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  message: string,
  locale: SupportedLocale,
  texts: MessageTexts,
): Promise<RenderedMessageEmail> {
  if (!CUSTOMER_MESSAGES.includes(message as CustomerMessage)) {
    throw new NotificationSettingsError('VALIDATION', 'message');
  }
  const kind = message as CustomerMessage;
  const written = parseMessageTexts(kind, locale, texts);
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'settings', 'view');
  if (typeof scope === 'string') throw new NotificationSettingsError(scope);
  const currency = scope.store.defaultCurrency ?? 'JOD';
  const ar = locale === 'ar';
  if (kind === 'abandonedCheckout') {
    const formatAmount = (amount: number) => formatMinorAmount(locale, amount, currency);
    return renderCartReminderEmail(
      {
        storeName: scope.store.name,
        locale,
        customerName: ar ? 'أحمد' : 'Ahmad',
        cartUrl: 'https://example.com/cart/recover/sample',
        unsubscribeUrl: 'https://example.com/cart/unsubscribe/sample',
        items: [
          {
            title: ar ? 'قميص كتان واسع' : 'Linen shirt',
            detail: ar ? 'M · الكمية 2' : 'M · Qty 2',
            amount: formatAmount(98_000),
          },
        ],
        subtotal: formatAmount(98_000),
      },
      written,
    );
  }
  return renderOrderMessageEmail(
    kind,
    {
      storeName: scope.store.name,
      orderUrl: 'https://example.com/orders/sample',
      locale,
      order: {
        number: 1042,
        currency,
        paymentMethod: 'cod',
        shippingAddress: {
          firstName: ar ? 'أحمد' : 'Ahmad',
          lastName: ar ? 'صالح' : 'Saleh',
          address1: ar ? 'شارع الرينبو 12' : 'Rainbow St 12',
          address2: null,
          city: ar ? 'عمّان' : 'Amman',
          region: 'JO-AM',
          country: 'JO',
        },
        shippingRate: { name: ar ? 'قياسي' : 'Standard' },
        lines: [
          {
            productTitle: ar ? 'قميص كتان واسع' : 'Linen shirt',
            variantTitle: 'M',
            quantity: 2,
            lineTotal: 98_000,
          },
        ],
        totals: {
          subtotal: 98_000,
          shipping: 3_000,
          codFee: 2_000,
          tax: 0,
          taxIncluded: true,
          total: 103_000,
        },
      },
      ...(kind === 'shippingUpdate'
        ? { shipment: { carrier: ar ? 'أرامكس' : 'Aramex', trackingNumber: 'AX 4482 1190 23' } }
        : {}),
      ...(kind === 'orderRefunded' ? { refundAmount: 49_000 } : {}),
    },
    written,
  );
}
