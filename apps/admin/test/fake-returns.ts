// Shipments, returns and refunds in memory for the admin's jsdom tests (P4-07c), on the fake
// orders: where an order ships from, a fulfilment, delivery, a return's steps, refunds (awaiting
// approval for a member with a refund limit, which cannot answer one), and the returns list.
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';
import { fakeOrders, readFakeText, type FakeOrder } from './fake-orders.ts';

/** The fake store's locations: one with stock, one without. */
const FAKE_LOCATIONS = [
  { locationId: 'location-amman', name: 'Amman Central', onHand: 5 },
  { locationId: 'location-irbid', name: 'Irbid', onHand: 0 },
];

/** A time every change in these tests takes. */
const NOW = '2026-12-23T12:00:00.000Z';

type PartLines = { orderLineId: string; quantity: number }[];

/**
 * Reads the lines of an input.
 *
 * @param value - The input's lines.
 * @returns The lines.
 */
function readFakeLines(value: unknown): PartLines {
  return Array.isArray(value) ? (value as PartLines) : [];
}

/**
 * Applies a change to an order and answers it under the mutation's name.
 *
 * @param order - The order, or `undefined` when not found.
 * @param field - The mutation's name.
 * @param change - The change; returns a refusal code to refuse.
 * @returns The response.
 */
function applyFakeChange(
  order: FakeOrder | undefined,
  field: string,
  change: (order: FakeOrder) => string | undefined,
): Response {
  if (!order) return buildGraphqlRefusal('NOT_FOUND', '');
  const refusal = change(order);
  return refusal ? buildGraphqlRefusal(refusal, '') : buildGraphqlReply({ [field]: order });
}

/**
 * Moves a return or a refund one status on, as the API does.
 *
 * @param order - The order.
 * @param field - The mutation's name.
 * @param partId - The part.
 * @returns The response, or `null` for another operation.
 */
function moveFakePart(order: FakeOrder | undefined, field: string, partId: string): Response {
  return applyFakeChange(order, field, (current) => {
    const steps: Record<string, [string, string]> = {
      approveOrderReturn: ['requested', 'approved'],
      rejectOrderReturn: ['requested', 'declined'],
      closeOrderReturn: ['received', 'closed'],
      approveOrderRefund: ['pending_approval', 'completed'],
      rejectOrderRefund: ['pending_approval', 'declined'],
    };
    const [from, to] = steps[field] ?? ['', ''];
    if (field.endsWith('Refund')) {
      if (fakeOrders.refundLimited) return 'FORBIDDEN';
      const refund = current.refunds.find((candidate) => candidate.id === partId);
      if (!refund) return 'NOT_FOUND';
      if (refund.status !== from) return 'INVALID_STATE';
      refund.status = to as typeof refund.status;
      if (to === 'completed') current.refunded += refund.amount;
      return undefined;
    }
    const sentBack = current.returns.find((candidate) => candidate.id === partId);
    if (!sentBack) return 'NOT_FOUND';
    if (sentBack.status !== from) return 'INVALID_STATE';
    sentBack.status = to as typeof sentBack.status;
    return undefined;
  });
}

/**
 * Answers the fulfilment, returns and refunds operations against the fake orders.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another operation.
 */
export function answerReturnsGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  const orderId = readFakeText(variables['orderId']);
  const order = fakeOrders.orders.find((candidate) => candidate.id === orderId);
  const input = (variables['input'] ?? {}) as Record<string, unknown>;
  if (query.includes('query OrderFulfillmentLocations')) {
    return buildGraphqlReply({
      orderFulfillmentLocations: FAKE_LOCATIONS.map((place) => ({
        locationId: place.locationId,
        name: place.name,
        lines: (order?.lines ?? []).map((line) => ({ orderLineId: line.id, onHand: place.onHand })),
      })),
    });
  }
  if (query.includes('mutation CreateOrderFulfillment')) {
    fakeOrders.inputs.push(input);
    return applyFakeChange(order, 'createOrderFulfillment', (current) => {
      const lines = readFakeLines(input['lines']);
      // A label bought from a shipping app (P5-08) comes back with the carrier's facts.
      const label = input['label'] as { appId: string } | null | undefined;
      const number = `SIM-${String(current.fulfillments.length + 1)}`;
      current.fulfillments.push({
        id: `shipment-${String(current.fulfillments.length + 1)}`,
        locationId: readFakeText(input['locationId']),
        carrier: label ? 'Aramex' : readFakeText(input['carrier']) || null,
        trackingNumber: label ? number : readFakeText(input['trackingNumber']) || null,
        status: 'shipped',
        createdAt: NOW,
        deliveredAt: null,
        carrierAppId: label?.appId ?? null,
        trackingUrl: label ? `https://track.example/${number}` : null,
        labelUrl: label ? `https://labels.example/${number}.pdf` : null,
        labelCost: label ? 3000 : null,
        trackingStatus: label ? 'labelCreated' : null,
        trackingUpdatedAt: label ? NOW : null,
        codAmount:
          label && current.paymentMethod === 'cod' ? (current.totals['total'] ?? null) : null,
        remittedAt: null,
        remittanceBatch: null,
        lines,
      });
      for (const item of lines) {
        const line = current.lines.find((candidate) => candidate.id === item.orderLineId);
        if (line) line.fulfilledQuantity += item.quantity;
      }
      current.fulfillmentStatus = current.lines.every(
        (line) => line.fulfilledQuantity >= line.quantity,
      )
        ? 'fulfilled'
        : 'partial';
      return undefined;
    });
  }
  if (query.includes('mutation MarkFulfillmentDelivered')) {
    return applyFakeChange(order, 'markFulfillmentDelivered', (current) => {
      const shipment = current.fulfillments.find(
        (candidate) => candidate.id === variables['fulfillmentId'],
      );
      if (shipment?.status !== 'shipped') return 'INVALID_STATE';
      shipment.status = 'delivered';
      shipment.deliveredAt = NOW;
      return undefined;
    });
  }
  if (query.includes('mutation CreateOrderReturn')) {
    fakeOrders.inputs.push(input);
    return applyFakeChange(order, 'createOrderReturn', (current) => {
      const lines = readFakeLines(input['lines']);
      current.returns.push({
        id: `return-${String(current.returns.length + 1)}`,
        number: 1001 + current.returns.length,
        status: 'requested',
        reason: readFakeText(input['reason']),
        restockLocationId: null,
        createdAt: NOW,
        receivedAt: null,
        closedAt: null,
        lines,
      });
      for (const item of lines) {
        const line = current.lines.find((candidate) => candidate.id === item.orderLineId);
        if (line) line.returnedQuantity += item.quantity;
      }
      return undefined;
    });
  }
  if (query.includes('mutation MarkOrderReturnReceived')) {
    fakeOrders.inputs.push({ locationId: variables['locationId'] ?? null });
    return applyFakeChange(order, 'markOrderReturnReceived', (current) => {
      const sentBack = current.returns.find((candidate) => candidate.id === variables['partId']);
      if (sentBack?.status !== 'approved') return 'INVALID_STATE';
      sentBack.status = 'received';
      sentBack.receivedAt = NOW;
      sentBack.restockLocationId = readFakeText(variables['locationId']) || null;
      return undefined;
    });
  }
  if (query.includes('mutation CreateOrderRefund')) {
    fakeOrders.inputs.push(input);
    return applyFakeChange(order, 'createOrderRefund', (current) => {
      const lines = readFakeLines(input['lines']);
      const figured =
        lines.reduce((sum, item) => {
          const line = current.lines.find((candidate) => candidate.id === item.orderLineId);
          return sum + (line?.unitPrice ?? 0) * item.quantity;
        }, 0) + (input['includeShipping'] === true ? Number(current.totals['shipping']) : 0);
      const amount = typeof input['amount'] === 'number' ? input['amount'] : figured;
      // A refund to the card waits for the payment app (P5-05).
      const status = fakeOrders.refundLimited
        ? 'pending_approval'
        : input['method'] === 'original_payment'
          ? 'processing'
          : 'completed';
      current.refunds.push({
        id: `refund-${String(current.refunds.length + 1)}`,
        returnId: readFakeText(input['returnId']) || null,
        status,
        method:
          input['method'] === 'cash' || input['method'] === 'original_payment'
            ? input['method']
            : 'bank_transfer',
        amount,
        shippingAmount: input['includeShipping'] === true ? Number(current.totals['shipping']) : 0,
        reason: readFakeText(input['reason']),
        createdAt: NOW,
        decidedAt: null,
        lines,
      });
      if (status === 'completed') {
        current.refunded += amount;
        current.paymentStatus =
          current.refunded >= Number(current.totals['total']) ? 'refunded' : 'partially_refunded';
      }
      return undefined;
    });
  }
  const step = /mutation (Approve|Reject|Close)Order(Return|Refund)/.exec(query);
  if (step) {
    const field = `${(step[1] ?? '').toLowerCase()}Order${step[2] ?? ''}`;
    return moveFakePart(order, field, readFakeText(variables['partId']));
  }
  if (query.includes('query StoreReturns')) {
    const status = readFakeText(variables['status']) || 'requested';
    const all = fakeOrders.orders.flatMap((each) =>
      each.returns.map((sentBack) => ({ order: each, sentBack })),
    );
    const statuses = ['requested', 'approved', 'declined', 'received', 'closed'];
    return buildGraphqlReply({
      storeReturns: {
        items: all
          .filter(({ sentBack }) => sentBack.status === status)
          .map(({ order: each, sentBack }) => ({
            id: sentBack.id,
            number: sentBack.number,
            status: sentBack.status,
            reason: sentBack.reason,
            createdAt: sentBack.createdAt,
            orderId: each.id,
            orderNumber: each.number,
            customerName: `${String(each.shippingAddress['firstName'])} ${String(each.shippingAddress['lastName'])}`,
            items: sentBack.lines.map((item) => ({
              title: each.lines.find((line) => line.id === item.orderLineId)?.productTitle ?? '',
              quantity: item.quantity,
            })),
          })),
        counts: Object.fromEntries(
          statuses.map((name) => [
            name,
            all.filter(({ sentBack }) => sentBack.status === name).length,
          ]),
        ),
        page: 1,
        pageSize: 25,
      },
    });
  }
  if (query.includes('query StoreReturn(')) {
    const owner = fakeOrders.orders.find((each) =>
      each.returns.some((sentBack) => sentBack.id === variables['returnId']),
    );
    return owner
      ? buildGraphqlReply({
          storeReturn: { return: { id: variables['returnId'] }, order: owner },
        })
      : buildGraphqlRefusal('NOT_FOUND', '');
  }
  return null;
}
