// The store's orders in memory for the admin's jsdom tests (P4-06b): a page of the list with
// its tab counts, an order with its timeline, and the actions refused as the API refuses them
// (an order no longer in the right status).
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';

/** An order as the API answers it. */
interface FakeOrder {
  id: string;
  number: number;
  status: 'unconfirmed' | 'awaiting_payment' | 'confirmed' | 'cancelled';
  paymentMethod: 'cod' | 'bank_transfer';
  paymentStatus: 'pending' | 'paid';
  currency: string;
  email: string | null;
  phone: string;
  note: string | null;
  marketingConsent: boolean;
  locale: string;
  createdAt: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
  totals: Record<string, number | boolean>;
  shippingAddress: Record<string, string | null>;
  shippingRate: { name: string; minDays: number | null; maxDays: number | null };
  lines: Record<string, unknown>[];
  events: {
    id: string;
    kind: string;
    actorType: string;
    actorName: string | null;
    note: string | null;
    createdAt: string;
  }[];
}

/** The fake store's orders, and the list queries the API received. */
export const fakeOrders = { orders: [] as FakeOrder[], queries: [] as Record<string, unknown>[] };

/**
 * Builds an order, changed per test.
 *
 * @param number - Its number.
 * @param change - What the test changes.
 * @returns The order.
 */
export function buildFakeOrder(number: number, change: Partial<FakeOrder> = {}): FakeOrder {
  return {
    id: `order-${String(number)}`,
    number,
    status: 'unconfirmed',
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    currency: 'JOD',
    email: 'ahmad@example.com',
    phone: '+962790000000',
    note: 'Ring twice',
    marketingConsent: true,
    locale: 'ar',
    createdAt: '2026-12-23T10:24:00.000Z',
    confirmedAt: null,
    cancelledAt: null,
    totals: {
      subtotal: 49_000,
      shipping: 3_000,
      codFee: 2_000,
      tax: 7_448,
      taxIncluded: true,
      total: 54_000,
    },
    shippingAddress: {
      firstName: 'Ahmad',
      lastName: 'Saleh',
      company: null,
      address1: 'Rainbow St 12',
      address2: null,
      city: 'Amman',
      region: 'JO-AM',
      postalCode: null,
      country: 'JO',
      phone: '+962790000000',
    },
    shippingRate: { name: 'Standard', minDays: 2, maxDays: 3 },
    lines: [
      {
        id: `line-${String(number)}`,
        variantId: 'variant-1',
        productTitle: 'Linen Shirt',
        variantTitle: 'M',
        quantity: 1,
        unitPrice: 49_000,
        lineTotal: 49_000,
      },
    ],
    events: [
      {
        id: `event-${String(number)}`,
        kind: 'placed',
        actorType: 'shopper',
        actorName: null,
        note: null,
        createdAt: '2026-12-23T10:24:00.000Z',
      },
    ],
    ...change,
  };
}

/**
 * Puts the store back to no orders.
 */
export function resetFakeOrders(): void {
  fakeOrders.orders = [];
  fakeOrders.queries = [];
}

/**
 * Changes an order when it is in one of `from`, writing the event, as the API does.
 *
 * @param orderId - The order.
 * @param field - The mutation's name in the answer.
 * @param from - The statuses it may be in.
 * @param change - What it becomes.
 * @param event - The timeline's event kind and note.
 * @returns The response.
 */
function changeFakeOrder(
  orderId: string,
  field: string,
  from: readonly FakeOrder['status'][],
  change: Partial<FakeOrder>,
  event: { kind: string; note?: string | null },
): Response {
  const order = fakeOrders.orders.find((candidate) => candidate.id === orderId);
  if (!order) return buildGraphqlRefusal('NOT_FOUND', '');
  if (!from.includes(order.status)) return buildGraphqlRefusal('INVALID_STATE', '');
  Object.assign(order, change);
  order.events.push({
    id: `event-${String(order.events.length + 1)}`,
    kind: event.kind,
    actorType: 'member',
    actorName: 'Ahmad Odeh',
    note: event.note ?? null,
    createdAt: '2026-12-23T11:00:00.000Z',
  });
  return buildGraphqlReply({ [field]: order });
}

/**
 * Reads a text variable.
 *
 * @param value - The variable.
 * @returns The text, or `''` for anything else.
 */
function readFakeText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Answers the orders' operations against the fake orders.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another operation.
 */
export function answerOrdersGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  const orderId = readFakeText(variables['orderId']);
  if (query.includes('query StoreOrders')) {
    const input = (variables['input'] ?? {}) as Record<string, unknown>;
    fakeOrders.queries.push(input);
    const tests = {
      all: () => true,
      toConfirm: (order: FakeOrder) => order.status === 'unconfirmed',
      unpaid: (order: FakeOrder) =>
        order.paymentStatus === 'pending' && order.status !== 'cancelled',
      cancelled: (order: FakeOrder) => order.status === 'cancelled',
    };
    const search = readFakeText(input['search']).toLowerCase();
    const matching = fakeOrders.orders.filter(
      (order) =>
        (!search ||
          String(order.number).includes(search.replace('#', '')) ||
          `${String(order.shippingAddress['firstName'])} ${String(order.shippingAddress['lastName'])}`
            .toLowerCase()
            .includes(search)) &&
        (!input['paymentMethod'] || order.paymentMethod === input['paymentMethod']),
    );
    const tab = (input['tab'] as keyof typeof tests | undefined) ?? 'all';
    const items = matching.filter(tests[tab]);
    return buildGraphqlReply({
      storeOrders: {
        items: items.map((order) => ({
          id: order.id,
          number: order.number,
          createdAt: order.createdAt,
          customerName: `${String(order.shippingAddress['firstName'])} ${String(order.shippingAddress['lastName'])}`,
          phone: order.phone,
          currency: order.currency,
          total: order.totals['total'],
          paymentMethod: order.paymentMethod,
          paymentStatus: order.paymentStatus,
          status: order.status,
        })),
        total: items.length,
        page: 1,
        pageSize: 25,
        pageCount: Math.ceil(items.length / 25),
        counts: Object.fromEntries(
          Object.entries(tests).map(([name, test]) => [name, matching.filter(test).length]),
        ),
      },
    });
  }
  if (query.includes('query StoreOrder(')) {
    const order = fakeOrders.orders.find((candidate) => candidate.id === orderId);
    return order ? buildGraphqlReply({ storeOrder: order }) : buildGraphqlRefusal('NOT_FOUND', '');
  }
  if (query.includes('mutation MarkOrderPaid')) {
    return changeFakeOrder(
      orderId,
      'markOrderPaid',
      ['awaiting_payment'],
      { status: 'confirmed', paymentStatus: 'paid' },
      { kind: 'markedPaid' },
    );
  }
  if (query.includes('mutation ConfirmOrderManually')) {
    return changeFakeOrder(
      orderId,
      'confirmOrderManually',
      ['unconfirmed'],
      { status: 'confirmed' },
      { kind: 'confirmedManually' },
    );
  }
  if (query.includes('mutation CancelOrder')) {
    const reason = readFakeText(variables['reason']).trim();
    return changeFakeOrder(
      orderId,
      'cancelOrder',
      ['unconfirmed', 'awaiting_payment', 'confirmed'],
      { status: 'cancelled' },
      { kind: 'cancelled', note: reason || null },
    );
  }
  if (query.includes('mutation AddOrderNote')) {
    return changeFakeOrder(
      orderId,
      'addOrderNote',
      ['unconfirmed', 'awaiting_payment', 'confirmed', 'cancelled'],
      {},
      { kind: 'note', note: String(variables['note']) },
    );
  }
  return null;
}
