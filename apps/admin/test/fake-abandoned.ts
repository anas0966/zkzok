// The store's started checkouts in memory for the admin's jsdom tests (P4-10b): three
// checkouts (one not reminded, one reminded, one recovered), the figures with a previous
// period, a reminder sent by hand once, and the recovery settings.
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';

/** A started checkout as the API returns it. */
interface FakeCartCheckout {
  id: string;
  number: number;
  createdAt: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  channel: 'email' | 'whatsapp';
  subtotal: number;
  currency: string;
  itemCount: number;
  recovery: 'notSent' | 'sent' | 'opened' | 'recovered';
  reminderSentAt: string | null;
  orderId: string | null;
  orderNumber: number | null;
  canSend: boolean;
}

/** The fake's state. */
export const fakeAbandoned: {
  checkouts: FakeCartCheckout[];
  settings: { enabled: boolean; delayHours: number };
  sent: string[];
  settingsSaves: unknown[];
} = { checkouts: [], settings: { enabled: true, delayHours: 1 }, sent: [], settingsSaves: [] };

/**
 * Builds one of the fake's checkouts.
 *
 * @param change - What differs from a checkout not reminded yet.
 * @returns The checkout.
 */
function buildFakeCheckout(change: Partial<FakeCartCheckout>): FakeCartCheckout {
  return {
    id: 'checkout-1',
    number: 1001,
    createdAt: '2026-12-20T09:00:00.000Z',
    firstName: 'Hani',
    lastName: 'Mansour',
    email: 'hani@example.com',
    phone: null,
    channel: 'email',
    subtotal: 71_000,
    currency: 'JOD',
    itemCount: 2,
    recovery: 'notSent',
    reminderSentAt: null,
    orderId: null,
    orderNumber: null,
    canSend: true,
    ...change,
  };
}

/**
 * Puts the checkouts and settings back as the tests start them.
 *
 * @returns Nothing.
 */
export function resetFakeAbandoned(): void {
  fakeAbandoned.checkouts = [
    buildFakeCheckout({}),
    buildFakeCheckout({
      id: 'checkout-2',
      number: 1002,
      firstName: 'Yazan',
      lastName: 'Ali',
      email: null,
      phone: '+962790000111',
      channel: 'whatsapp',
      recovery: 'sent',
      reminderSentAt: '2026-12-20T10:00:00.000Z',
      canSend: false,
    }),
    buildFakeCheckout({
      id: 'checkout-3',
      number: 1003,
      firstName: 'Leen',
      lastName: 'Jaber',
      channel: 'whatsapp',
      recovery: 'recovered',
      reminderSentAt: '2026-12-19T10:00:00.000Z',
      orderId: 'order-1',
      orderNumber: 1041,
      canSend: false,
    }),
  ];
  fakeAbandoned.settings = { enabled: true, delayHours: 1 };
  fakeAbandoned.sent = [];
  fakeAbandoned.settingsSaves = [];
}

/**
 * Answers the abandoned checkouts' operations.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another screen's operation.
 */
export function answerAbandonedGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  if (query.includes('query StoreCartCheckouts')) {
    return buildGraphqlReply({
      storeCartCheckouts: { items: fakeAbandoned.checkouts, page: 1, pageCount: 1 },
    });
  }
  if (query.includes('query StoreCartRecoverySummary')) {
    return buildGraphqlReply({
      storeCartRecoverySummary: {
        current: { abandoned: 212, recovered: 38, recoveredSales: 2_940_000 },
        previous: { abandoned: 200, recovered: 34, recoveredSales: 2_520_000 },
        currency: 'JOD',
        bestChannel: 'whatsapp',
        bestChannelRecovered: 27,
      },
    });
  }
  if (query.includes('mutation SendCartReminder')) {
    const checkout = fakeAbandoned.checkouts.find((row) => row.id === variables['checkoutId']);
    if (!checkout?.canSend) return buildGraphqlRefusal('NOT_FOUND');
    fakeAbandoned.sent.push(checkout.id);
    Object.assign(checkout, {
      recovery: 'sent',
      canSend: false,
      reminderSentAt: '2026-12-24T10:00:00.000Z',
    });
    return buildGraphqlReply({ sendCartReminder: checkout });
  }
  if (query.includes('query StoreCartRecovery')) {
    return buildGraphqlReply({ storeCartRecovery: fakeAbandoned.settings });
  }
  if (query.includes('mutation SaveStoreCartRecovery')) {
    fakeAbandoned.settingsSaves.push(variables);
    fakeAbandoned.settings = {
      enabled: variables['enabled'] === true,
      delayHours: Number(variables['delayHours']),
    };
    return buildGraphqlReply({ saveStoreCartRecovery: fakeAbandoned.settings });
  }
  return null;
}
