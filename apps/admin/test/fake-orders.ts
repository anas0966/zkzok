// The store's orders in memory for the admin's jsdom tests (P4-06b): a page of the list with
// its tab counts, an order with its timeline, and the actions refused as the API refuses them
// (an order no longer in the right status). Shipments, returns and refunds: fake-returns.ts.
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';

/** Units of an order line in a shipment, a return or a refund. */
interface FakePartLine {
  orderLineId: string;
  quantity: number;
}

/** An order line as the API answers it. */
export interface FakeOrderLine {
  id: string;
  variantId: string;
  productTitle: string;
  variantTitle: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  fulfilledQuantity: number;
  returnedQuantity: number;
  refundedQuantity: number;
  countsStock: boolean;
}

/** An order as the API answers it. */
export interface FakeOrder {
  id: string;
  number: number;
  status: 'unconfirmed' | 'awaiting_payment' | 'confirmed' | 'cancelled';
  paymentMethod: 'cod' | 'bank_transfer' | 'card';
  paymentStatus: 'pending' | 'paid' | 'partially_refunded' | 'refunded';
  fulfillmentStatus: 'unfulfilled' | 'partial' | 'fulfilled';
  refunded: number;
  customerId: string | null;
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
  lines: FakeOrderLine[];
  fulfillments: {
    id: string;
    locationId: string;
    carrier: string | null;
    trackingNumber: string | null;
    status: 'shipped' | 'delivered';
    createdAt: string;
    deliveredAt: string | null;
    /** A label's facts (P5-08); absent on a shipment typed by hand. */
    carrierAppId?: string | null;
    trackingUrl?: string | null;
    labelUrl?: string | null;
    labelCost?: number | null;
    trackingStatus?: string | null;
    trackingUpdatedAt?: string | null;
    codAmount?: number | boolean | null;
    remittedAt?: string | null;
    remittanceBatch?: string | null;
    lines: FakePartLine[];
  }[];
  returns: {
    id: string;
    number: number;
    status: 'requested' | 'approved' | 'declined' | 'received' | 'closed';
    reason: string;
    restockLocationId: string | null;
    createdAt: string;
    receivedAt: string | null;
    closedAt: string | null;
    lines: FakePartLine[];
  }[];
  refunds: {
    id: string;
    returnId: string | null;
    status: 'pending_approval' | 'processing' | 'completed' | 'declined' | 'failed';
    method: 'bank_transfer' | 'cash' | 'original_payment';
    amount: number;
    shippingAmount: number;
    reason: string;
    createdAt: string;
    decidedAt: string | null;
    lines: FakePartLine[];
  }[];
  events: {
    id: string;
    kind: string;
    actorType: string;
    actorName: string | null;
    note: string | null;
    createdAt: string;
  }[];
  /** A card order's payment attempts (P5-05). */
  paymentAttempts: {
    attempt: number;
    appName: string;
    status: 'pending' | 'requiresAction' | 'succeeded' | 'failed' | 'canceled';
    failureCode: string | null;
    amount: number;
    currency: string;
    createdAt: string;
  }[];
}

/** The fake store's orders, and the list queries the API received. */
export const fakeOrders = {
  orders: [] as FakeOrder[],
  queries: [] as Record<string, unknown>[],
  /** The inputs of fulfilments, returns and refunds the API received. */
  inputs: [] as Record<string, unknown>[],
  /** Whether the member's role has a refund limit (refunds wait for approval). */
  refundLimited: false,
};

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
    fulfillmentStatus: 'unfulfilled',
    refunded: 0,
    customerId: null,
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
        fulfilledQuantity: 0,
        returnedQuantity: 0,
        refundedQuantity: 0,
        countsStock: true,
      },
    ],
    fulfillments: [],
    returns: [],
    refunds: [],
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
    paymentAttempts: [],
    ...change,
  };
}

/**
 * Puts the store back to no orders.
 */
export function resetFakeOrders(): void {
  fakeOrders.orders = [];
  fakeOrders.queries = [];
  fakeOrders.inputs = [];
  fakeOrders.refundLimited = false;
}

/**
 * Changes an order when it is in one of `from`, writing the event, as the API does (also for
 * fake-returns.ts).
 *
 * @param orderId - The order.
 * @param field - The mutation's name in the answer.
 * @param from - The statuses it may be in.
 * @param change - What it becomes.
 * @param event - The timeline's event kind and note.
 * @returns The response.
 */
export function changeFakeOrder(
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
export function readFakeText(value: unknown): string {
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
      unfulfilled: (order: FakeOrder) =>
        order.status === 'confirmed' && order.fulfillmentStatus !== 'fulfilled',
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
        (!input['paymentMethod'] || order.paymentMethod === input['paymentMethod']) &&
        (!input['customerId'] || order.customerId === input['customerId']),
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
          fulfillmentStatus: order.fulfillmentStatus,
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
