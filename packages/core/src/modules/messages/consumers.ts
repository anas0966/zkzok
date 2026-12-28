/**
 * The worker's message consumers (P4-09, ADR-0028): `order-messages` tells the shopper of
 * their order (confirmed, shipped, cancelled, refunded) by email and WhatsApp as the store
 * chose; `staff-alerts` tells the store's people of a new order, of low stock and of the
 * monthly order limit before verification (P5-03) by email.
 * Each sending is taken in the store's transaction together with the send itself: a failed
 * send rolls the taking back and the event is tried again; a handled event sends nothing again.
 * @module messages
 */
import type { SupportedLocale } from '@zkzok/i18n';
import { runInPublicStoreContext, runInTenantContext, type DatabaseClient } from '@zkzok/db';
import {
  CART_REMINDER_EVENT,
  CartError,
  readCartReminder,
  saveCartReminderChannel,
  type CartReminder,
} from '../cart/index.ts';
import { findAppListing } from '../apps/index.ts';
import { readStoreMessageOrigin } from '../domains/index.ts';
import type { OutboxConsumer, OutboxDelivery } from '../events/index.ts';
import { readMailboxAddress } from '../mail/index.ts';
import type { MediaUrlBuilder } from '../media/index.ts';
import {
  NotificationLimitError,
  STAFF_ALERT_AREAS,
  hashNotificationRecipient,
  listAlertOptOuts,
  readMessageText,
  readStoreMessageSetting,
  renderMessageText,
  reserveMessageDelivery,
  sendNotification,
  type CustomerMessage,
  type NotificationChannel,
  type NotificationChannelName,
  type NotificationPurpose,
  type StaffAlert,
} from '../notifications/index.ts';
import { collectStoreOrder, createTrackingToken, type StoreOrder } from '../orders/index.ts';
import { readPublicStore, type StoreCurrency } from '../stores/index.ts';
import { formatMinorAmount } from '../stores/money.ts';
import { listStoreAlertRecipients } from '../team/index.ts';
import {
  buildCartReminderText,
  buildMessageValues,
  buildOrderMessageText,
  renderCartReminderEmail,
  renderOrderMessageEmail,
  renderStaffAlertEmail,
  type CartReminderFacts,
  type OrderMessageFacts,
} from './content.ts';

/** What the message consumers need. */
export interface MessageDependencies {
  readonly database: DatabaseClient;
  /** WhatsApp, SMS and email (`createNotificationChannels`). */
  readonly channels: readonly NotificationChannel[];
  /** The key order tracking links are made with (`createOrderKeys`). */
  readonly trackingKey: Buffer;
  /** The key cart reminder links are made with (`createCartRecoveryKey`, P4-10). */
  readonly recoveryKey: Buffer;
  /** Image links, to price a reminder's cart (imgproxy). */
  readonly urls: MediaUrlBuilder;
  /** A free address's URL from its subdomain (`readDomainsConfig`). */
  readonly buildStorefrontUrl: (subdomain: string) => string;
  /** The admin's address (`APP_URL`), for the staff alerts' buttons. */
  readonly adminUrl: string;
  /** The platform's `From` (`MAIL_FROM`): its address sends until the store's is verified. */
  readonly platformFrom: string;
}

/** The customer message each order event sends. */
const ORDER_EVENT_MESSAGES: Readonly<Record<string, CustomerMessage>> = {
  'order.placed': 'orderConfirmation',
  'order.confirmed': 'orderConfirmation',
  'order.fulfilled': 'shippingUpdate',
  'order.cancelled': 'orderCancelled',
  'order.refunded': 'orderRefunded',
};

/**
 * One cart reminder a day per recipient and store (P4-12): anyone can type someone else's
 * email or phone at a checkout, so many carts must not mean many reminders.
 */
const CART_REMINDER_LIMIT = { count: 1, minutes: 24 * 60 } as const;

/** Each message's approved WhatsApp template (store name, order number, order link). */
const WHATSAPP_TEMPLATES: Readonly<Record<CustomerMessage, string>> = {
  orderConfirmation: 'order_confirmed',
  shippingUpdate: 'order_shipped',
  orderCancelled: 'order_cancelled',
  orderRefunded: 'order_refunded',
  abandonedCheckout: 'cart_reminder',
};

/**
 * Reads an event's value as text: a text or a number as written, anything else as nothing.
 *
 * @param value - The payload's value.
 * @returns The text.
 */
function readPayloadText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/** The store as its messages name it. */
interface MessageStore {
  readonly name: string;
  readonly defaultLanguage: SupportedLocale;
  readonly storeUrl: string;
  readonly senderAddress: string | null;
}

/**
 * Reads the store a message comes from: its name, language, address and sender.
 *
 * @param deps - The dependencies.
 * @param storeId - The store.
 * @returns The store, or `null` when shoppers cannot see it (nothing is sent then).
 */
async function readMessageStore(
  deps: MessageDependencies,
  storeId: string,
): Promise<MessageStore | null> {
  const store = await runInPublicStoreContext(deps.database, storeId, (tx) => readPublicStore(tx));
  const origin = await readStoreMessageOrigin(deps.database, storeId, deps.buildStorefrontUrl);
  if (!store || !origin) return null;
  return {
    name: store.name,
    defaultLanguage: store.defaultLanguage,
    storeUrl: origin.storeUrl,
    senderAddress: origin.senderAddress,
  };
}

/**
 * Sends one message on one channel unless sent already for this event: the taking and the
 * sending share the store's transaction, so a failed send is tried again with the event.
 * A recipient over their limit is skipped.
 *
 * @param deps - The dependencies.
 * @param delivery - The event.
 * @param send - The message, its purpose, the recipient and the channels.
 * @param send.purpose - The message or alert.
 * @param send.recipient - Their email or phone.
 * @param send.channels - The channels, in order.
 * @param send.message - The content.
 * @param send.limit - The recipient's limit, when not the platform's.
 * @returns Whether it went (now or for this event before); `false` when over the limit.
 * @throws What a failed send throws, to try again.
 */
async function sendStoreMessageOnce(
  deps: MessageDependencies,
  delivery: OutboxDelivery,
  send: {
    readonly purpose: NotificationPurpose;
    readonly recipient: { readonly phone?: string; readonly email?: string };
    readonly channels: readonly NotificationChannelName[];
    readonly message: Parameters<typeof sendNotification>[1]['message'];
    /** At most this many to the recipient per store and window; the platform's by default. */
    readonly limit?: Parameters<typeof sendNotification>[1]['limit'];
  },
): Promise<boolean> {
  const address = send.recipient.email ?? send.recipient.phone ?? '';
  return runInTenantContext(deps.database, { storeId: delivery.storeId }, async (tx) => {
    const first = await reserveMessageDelivery(tx, {
      storeId: delivery.storeId,
      eventId: delivery.eventId,
      message: send.purpose,
      recipientHash: hashNotificationRecipient(`${send.channels.join('+')}:${address}`),
    });
    if (!first) return true;
    try {
      await sendNotification(
        { client: deps.database, channels: deps.channels },
        {
          storeId: delivery.storeId,
          purpose: send.purpose,
          recipient: send.recipient,
          channels: send.channels,
          message: send.message,
          ...(send.limit ? { limit: send.limit } : {}),
        },
      );
      return true;
    } catch (error) {
      // Over the recipient's limit: nothing to try again.
      if (!(error instanceof NotificationLimitError)) throw error;
      return false;
    }
  });
}

/**
 * Builds the facts of an order's message: the store, the order's page (its tracking link,
 * in its language), and the shipment or refund the event is about.
 *
 * @param deps - The dependencies.
 * @param store - The store.
 * @param order - The order.
 * @param orderId - Its id.
 * @param delivery - The event.
 * @returns The facts.
 */
function buildOrderMessageFacts(
  deps: MessageDependencies,
  store: MessageStore,
  order: StoreOrder,
  orderId: string,
  delivery: OutboxDelivery,
): OrderMessageFacts {
  const prefix = order.locale === store.defaultLanguage ? '' : `/${order.locale}`;
  const shipment = order.fulfillments.find(
    (entry) => entry.id === delivery.payload['fulfillmentId'],
  );
  const amount = delivery.payload['amount'];
  return {
    storeName: store.name,
    orderUrl: `${store.storeUrl}${prefix}/orders/${createTrackingToken(deps.trackingKey, orderId)}`,
    locale: order.locale,
    order,
    ...(shipment
      ? {
          shipment: {
            carrier: shipment.carrier,
            trackingNumber: shipment.trackingNumber,
            trackingUrl: shipment.trackingUrl,
          },
        }
      : {}),
    ...(typeof amount === 'number' ? { refundAmount: amount } : {}),
  };
}

/**
 * Handles an order event for its shopper: the message it means, on the channels the store
 * left on, to the order's email and phone. A cash-on-delivery order waiting for its code is
 * confirmed later (`order.confirmed`), so its placing sends nothing yet.
 *
 * @param deps - The dependencies.
 * @param delivery - The event.
 * @returns Resolves once handled.
 * @throws What a failed send throws, to try again.
 */
export async function handleOrderMessageEvent(
  deps: MessageDependencies,
  delivery: OutboxDelivery,
): Promise<void> {
  const message = ORDER_EVENT_MESSAGES[delivery.kind];
  const orderId = delivery.payload['orderId'];
  if (!message || typeof orderId !== 'string') return;
  if (delivery.kind === 'order.placed' && delivery.payload['status'] === 'unconfirmed') return;
  // The merchant chose not to tell the customer of this shipment (screen 57, P5-08).
  if (delivery.kind === 'order.fulfilled' && delivery.payload['notify'] === false) return;
  const store = await readMessageStore(deps, delivery.storeId);
  if (!store) return;
  const { order, setting } = await runInTenantContext(
    deps.database,
    { storeId: delivery.storeId },
    async (tx) => ({
      order: await collectStoreOrder(tx, orderId),
      setting: await readStoreMessageSetting(tx, message),
    }),
  );
  const facts = buildOrderMessageFacts(deps, store, order, orderId, delivery);
  if (setting.emailEnabled && order.email) {
    const email = renderOrderMessageEmail(message, facts, setting.texts[order.locale]);
    await sendStoreMessageOnce(deps, delivery, {
      purpose: message,
      recipient: { email: order.email },
      channels: ['email'],
      message: {
        locale: order.locale,
        ...email,
        from: {
          name: store.name,
          address: store.senderAddress ?? readMailboxAddress(deps.platformFrom),
        },
        replyTo: store.senderAddress ?? undefined,
      },
    });
  }
  if (setting.whatsappEnabled) {
    const values = buildMessageValues(facts);
    await sendStoreMessageOnce(deps, delivery, {
      purpose: message,
      recipient: { phone: order.phone },
      channels: ['whatsapp', 'sms'],
      message: {
        locale: order.locale,
        text: buildOrderMessageText(message, facts),
        whatsappTemplate: {
          name: WHATSAPP_TEMPLATES[message],
          language: order.locale,
          parameters: [
            values['store_name'] ?? '',
            values['order_number'] ?? '',
            values['order_url'] ?? '',
          ],
        },
      },
    });
  }
}

/**
 * Reads what a staff alert is about from its event: the values, the admin's page, and the
 * alert, or `null` for an event no alert follows.
 *
 * @param deps - The dependencies.
 * @param delivery - The event.
 * @param locale - The store's language.
 * @returns The alert and its facts.
 */
async function readStaffAlert(
  deps: MessageDependencies,
  delivery: OutboxDelivery,
  locale: SupportedLocale,
): Promise<{
  readonly alert: StaffAlert;
  readonly adminUrl: string;
  readonly values: Record<string, string>;
} | null> {
  const storePath = `${deps.adminUrl.replace(/\/$/u, '')}/s/${delivery.storeId}`;
  const { payload } = delivery;
  if (delivery.kind === 'order.placed' && typeof payload['orderId'] === 'string') {
    const orderId = payload['orderId'];
    const order = await runInTenantContext(deps.database, { storeId: delivery.storeId }, (tx) =>
      collectStoreOrder(tx, orderId),
    );
    return {
      alert: 'newOrder',
      adminUrl: `${storePath}/orders/${orderId}`,
      values: {
        order_number: String(order.number),
        customer_name:
          `${order.shippingAddress.firstName} ${order.shippingAddress.lastName}`.trim(),
        order_total: formatMinorAmount(locale, order.totals.total, order.currency as StoreCurrency),
      },
    };
  }
  if (delivery.kind === 'store.orderLimitNear') {
    // The monthly order limit before verification (P5-03), at 40 and at 50 orders.
    return {
      alert: 'orderLimit',
      adminUrl: `${storePath}/settings/verification`,
      values: {
        count: readPayloadText(payload['count']),
        limit: readPayloadText(payload['limit']),
      },
    };
  }
  if (delivery.kind === 'payment.disputeOpened') {
    // A dispute at a payment app (P5-07): its amount and reason, and the payouts page.
    const amount = Number(payload['amount']);
    const currency = readPayloadText(payload['currency']);
    return {
      alert: 'disputeOpened',
      adminUrl: `${storePath}/payouts`,
      values: {
        app:
          findAppListing(readPayloadText(payload['appId']))?.name ??
          readPayloadText(payload['appId']),
        amount:
          Number.isSafeInteger(amount) && /^[A-Z]{3}$/u.test(currency)
            ? formatMinorAmount(locale, amount, currency as StoreCurrency)
            : readPayloadText(payload['amount']),
        reason: readPayloadText(payload['reason']).replaceAll('_', ' ').toLowerCase(),
      },
    };
  }
  if (delivery.kind === 'inventory.lowStock') {
    const options = Array.isArray(payload['optionValues']) ? payload['optionValues'] : [];
    return {
      alert: 'lowStock',
      adminUrl: `${storePath}/inventory`,
      values: {
        product_title: [readPayloadText(payload['productTitle']), ...options.map(readPayloadText)]
          .filter(Boolean)
          .join(' · '),
        available: readPayloadText(payload['available']),
        threshold: readPayloadText(payload['threshold']),
      },
    };
  }
  return null;
}

/**
 * Handles an event for the store's people: a new order or low stock, by email to each member
 * whose role reaches the area and who did not stop the alert, in the store's language.
 *
 * @param deps - The dependencies.
 * @param delivery - The event.
 * @returns Resolves once handled.
 * @throws What a failed send throws, to try again.
 */
export async function handleStaffAlertEvent(
  deps: MessageDependencies,
  delivery: OutboxDelivery,
): Promise<void> {
  const store = await readMessageStore(deps, delivery.storeId);
  if (!store) return;
  const found = await readStaffAlert(deps, delivery, store.defaultLanguage);
  if (!found) return;
  const recipients = await listStoreAlertRecipients(
    deps.database,
    delivery.storeId,
    STAFF_ALERT_AREAS[found.alert],
  );
  const stopped = await runInTenantContext(deps.database, { storeId: delivery.storeId }, (tx) =>
    listAlertOptOuts(tx, found.alert),
  );
  const email = renderStaffAlertEmail(found.alert, {
    storeName: store.name,
    locale: store.defaultLanguage,
    adminUrl: found.adminUrl,
    values: found.values,
  });
  for (const recipient of recipients) {
    if (stopped.has(recipient.userId)) continue;
    await sendStoreMessageOnce(deps, delivery, {
      purpose: found.alert,
      recipient: { email: recipient.email },
      channels: ['email'],
      message: { locale: store.defaultLanguage, ...email },
    });
  }
}

/**
 * Builds a cart reminder's facts: its links on the storefront (in the shopper's language),
 * and the cart's lines and subtotal formatted.
 *
 * @param store - The store.
 * @param reminder - The reminder.
 * @returns The facts.
 */
function buildCartReminderFacts(store: MessageStore, reminder: CartReminder): CartReminderFacts {
  const { locale, cart } = reminder;
  const prefix = locale === store.defaultLanguage ? '' : `/${locale}`;
  const base = `${store.storeUrl}${prefix}/cart`;
  const formatAmount = (amount: { amountMinor: number; currency: string }) =>
    formatMinorAmount(locale, amount.amountMinor, amount.currency as StoreCurrency);
  return {
    storeName: store.name,
    locale,
    customerName: reminder.firstName,
    cartUrl: `${base}/recover/${reminder.recoveryToken}`,
    unsubscribeUrl: `${base}/unsubscribe/${reminder.recoveryToken}`,
    items: cart.lines.map((line) => ({
      title: line.productTitle,
      detail: [
        line.title,
        renderMessageText(readMessageText('label.quantity', locale), {
          quantity: String(line.quantity),
        }),
      ]
        .filter(Boolean)
        .join(' · '),
      amount: line.lineTotal ? formatAmount(line.lineTotal) : '',
    })),
    subtotal: formatAmount(cart.subtotal),
  };
}

/**
 * Handles `checkout.abandoned`: the store's cart reminder to the shopper, by email and
 * WhatsApp as the store left them on, unless they ordered meanwhile, the cart is gone, or they
 * stopped the reminders. The first channel it reaches is kept for screen 63.
 *
 * @param deps - The dependencies.
 * @param delivery - The event.
 * @returns Resolves once handled.
 * @throws What a failed send throws, to try again.
 * @see requestCartReminder - records the event.
 */
export async function handleCartReminderEvent(
  deps: MessageDependencies,
  delivery: OutboxDelivery,
): Promise<void> {
  const checkoutId = delivery.payload['checkoutId'];
  if (typeof checkoutId !== 'string') return;
  const store = await readMessageStore(deps, delivery.storeId);
  if (!store) return;
  const reminder = await readCartReminder(deps, delivery.storeId, checkoutId).catch(
    (error: unknown) => {
      if (error instanceof CartError) return null;
      throw error;
    },
  );
  if (!reminder) return;
  const setting = await runInTenantContext(deps.database, { storeId: delivery.storeId }, (tx) =>
    readStoreMessageSetting(tx, 'abandonedCheckout'),
  );
  const facts = buildCartReminderFacts(store, reminder);
  if (setting.emailEnabled && reminder.email) {
    const email = renderCartReminderEmail(facts, setting.texts[reminder.locale]);
    const sent = await sendStoreMessageOnce(deps, delivery, {
      purpose: 'abandonedCheckout',
      recipient: { email: reminder.email },
      limit: CART_REMINDER_LIMIT,
      channels: ['email'],
      message: {
        locale: reminder.locale,
        ...email,
        from: {
          name: store.name,
          address: store.senderAddress ?? readMailboxAddress(deps.platformFrom),
        },
        replyTo: store.senderAddress ?? undefined,
      },
    });
    if (sent) await saveCartReminderChannel(deps.database, delivery.storeId, checkoutId, 'email');
  }
  if (setting.whatsappEnabled && reminder.phone) {
    const sent = await sendStoreMessageOnce(deps, delivery, {
      purpose: 'abandonedCheckout',
      recipient: { phone: reminder.phone },
      limit: CART_REMINDER_LIMIT,
      channels: ['whatsapp', 'sms'],
      message: {
        locale: reminder.locale,
        text: buildCartReminderText(facts),
        whatsappTemplate: {
          name: WHATSAPP_TEMPLATES.abandonedCheckout,
          language: reminder.locale,
          parameters: [store.name, facts.cartUrl],
        },
      },
    });
    if (sent) {
      await saveCartReminderChannel(deps.database, delivery.storeId, checkoutId, 'whatsapp');
    }
  }
}

/**
 * Builds the worker's message consumers.
 *
 * @param deps - The dependencies.
 * @returns `order-messages`, `staff-alerts` and `cart-reminders`.
 * @see handleOrderMessageEvent - the shopper's messages.
 * @see handleCartReminderEvent - the cart reminders.
 * @see handleStaffAlertEvent - the store's people's alerts.
 */
export function createMessageConsumers(deps: MessageDependencies): OutboxConsumer[] {
  return [
    {
      name: 'order-messages',
      kinds: Object.keys(ORDER_EVENT_MESSAGES),
      handle: (delivery) => handleOrderMessageEvent(deps, delivery),
    },
    {
      name: 'staff-alerts',
      kinds: [
        'order.placed',
        'inventory.lowStock',
        'store.orderLimitNear',
        'payment.disputeOpened',
      ],
      handle: (delivery) => handleStaffAlertEvent(deps, delivery),
    },
    {
      name: 'cart-reminders',
      kinds: [CART_REMINDER_EVENT],
      handle: (delivery) => handleCartReminderEvent(deps, delivery),
    },
  ];
}
