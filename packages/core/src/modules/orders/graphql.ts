/**
 * Orders in the admin's GraphQL schema (P4-06): screen 14's list and screen 17's order with
 * its timeline, read with orders: view; marking a transfer paid, confirming by hand,
 * cancelling and team notes with orders: edit, the first three recorded in the activity log
 * by order number.
 * @module orders
 */
import { CustomerAddressValueType } from '../customers/index.ts';
import { SHIPMENT_TRACKING_STATUSES } from '@zkzok/app-sdk/shipping';
import type { CarrierLabelQuote } from '../shipping/index.ts';
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { applyViewerContactLimit } from '../permissions/index.ts';
import { runStoreAudited } from '../stores/index.ts';
import {
  ORDER_LIST_TABS,
  addOrderNote,
  cancelOrder,
  confirmOrderManually,
  findStoreOrder,
  listStoreOrders,
  markOrderPaid,
  sumUnpaidStoreOrders,
  type OrderListItem,
  type OrderListPage,
  type StoreOrder,
  type StoreOrderEvent,
  type StoreOrderFulfillment,
  type UnpaidOrderTotal,
} from './admin.ts';
import { SALES_PERIODS, readStoreSales, type StoreSalesFigure } from './sales.ts';
import { readStoreOrderUsage, type StoreOrderUsage } from './limits.ts';
import {
  createOrderFulfillment,
  markFulfillmentDelivered,
  readOrderLabelQuotes,
} from './fulfillment.ts';
import {
  readCodRemittanceOverview,
  type CodRemittanceOverview,
  type CodShipmentRecord,
} from './shipments.ts';
import {
  OrderRefundType,
  OrderReturnType,
  registerOrderReturnsGraphql,
} from './returns-graphql.ts';
import {
  FULFILLMENT_STATUSES,
  ORDER_EVENT_KINDS,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  SHIPMENT_STATUSES,
  type OrderTotals,
} from './rules.ts';
import type { OrderShippingRate } from './schema.ts';

const OrderStatusEnum = builder.enumType('OrderStatus', { values: ORDER_STATUSES });
const PaymentMethodEnum = builder.enumType('PaymentMethod', { values: PAYMENT_METHODS });
const PaymentStatusEnum = builder.enumType('PaymentStatus', { values: PAYMENT_STATUSES });
const FulfillmentStatusEnum = builder.enumType('FulfillmentStatus', {
  values: FULFILLMENT_STATUSES,
});
const ShipmentStatusEnum = builder.enumType('ShipmentStatus', { values: SHIPMENT_STATUSES });
const OrderListTabEnum = builder.enumType('OrderListTab', { values: ORDER_LIST_TABS });
const OrderEventKindEnum = builder.enumType('OrderEventKind', { values: ORDER_EVENT_KINDS });
const OrderEventActorEnum = builder.enumType('OrderEventActor', {
  values: ['shopper', 'member', 'system'] as const,
});

const OrderListItemType = builder.objectRef<OrderListItem>('OrderListItem').implement({
  description: 'An order in the list (screen 14).',
  fields: (t) => ({
    id: t.exposeID('id'),
    number: t.exposeInt('number'),
    createdAt: t.expose('createdAt', { type: 'DateTime' }),
    customerName: t.exposeString('customerName'),
    phone: t.string({
      resolve: async (row, _args, context) =>
        (await applyViewerContactLimit(context, row.storeId, { phone: row.phone })).phone,
    }),
    currency: t.exposeString('currency'),
    total: t.expose('total', { type: 'MinorAmount' }),
    paymentMethod: t.expose('paymentMethod', { type: PaymentMethodEnum }),
    paymentStatus: t.expose('paymentStatus', { type: PaymentStatusEnum }),
    status: t.expose('status', { type: OrderStatusEnum }),
    fulfillmentStatus: t.expose('fulfillmentStatus', { type: FulfillmentStatusEnum }),
    itemCount: t.exposeInt('itemCount', { description: 'Units ordered across its lines.' }),
  }),
});

const OrderTabCountsType = builder.objectRef<OrderListPage['counts']>('OrderTabCounts').implement({
  description: 'How many orders each tab holds under the same search and filters.',
  fields: (t) => ({
    all: t.exposeInt('all'),
    toConfirm: t.exposeInt('toConfirm'),
    unpaid: t.exposeInt('unpaid'),
    unfulfilled: t.exposeInt('unfulfilled'),
    cancelled: t.exposeInt('cancelled'),
  }),
});

const OrderListPageType = builder.objectRef<OrderListPage>('OrderListPage').implement({
  description: 'A page of the store’s orders, newest first.',
  fields: (t) => ({
    items: t.field({ type: [OrderListItemType], resolve: (page) => [...page.items] }),
    total: t.exposeInt('total'),
    page: t.exposeInt('page'),
    pageSize: t.exposeInt('pageSize'),
    pageCount: t.exposeInt('pageCount'),
    counts: t.field({ type: OrderTabCountsType, resolve: (page) => page.counts }),
  }),
});

const OrderTotalsType = builder.objectRef<OrderTotals>('OrderTotals').implement({
  description: 'An order’s amounts, in its currency’s minor unit.',
  fields: (t) => ({
    subtotal: t.expose('subtotal', { type: 'MinorAmount' }),
    shipping: t.expose('shipping', { type: 'MinorAmount' }),
    codFee: t.expose('codFee', { type: 'MinorAmount' }),
    tax: t.expose('tax', { type: 'MinorAmount' }),
    taxIncluded: t.exposeBoolean('taxIncluded'),
    total: t.expose('total', { type: 'MinorAmount' }),
  }),
});

const OrderShippingRateType = builder.objectRef<OrderShippingRate>('OrderShippingRate').implement({
  description: 'The shipping rate an order was sold with.',
  fields: (t) => ({
    name: t.exposeString('name'),
    minDays: t.exposeInt('minDays', { nullable: true }),
    maxDays: t.exposeInt('maxDays', { nullable: true }),
  }),
});

const OrderLineType = builder.objectRef<StoreOrder['lines'][number]>('OrderLine').implement({
  description: 'A line as it was sold.',
  fields: (t) => ({
    id: t.exposeID('id'),
    variantId: t.exposeID('variantId'),
    productTitle: t.exposeString('productTitle'),
    variantTitle: t.exposeString('variantTitle', { nullable: true }),
    quantity: t.exposeInt('quantity'),
    unitPrice: t.expose('unitPrice', { type: 'MinorAmount' }),
    lineTotal: t.expose('lineTotal', { type: 'MinorAmount' }),
    fulfilledQuantity: t.exposeInt('fulfilledQuantity'),
    returnedQuantity: t.exposeInt('returnedQuantity'),
    refundedQuantity: t.exposeInt('refundedQuantity'),
    countsStock: t.exposeBoolean('countsStock'),
  }),
});

const OrderFulfillmentLineType = builder
  .objectRef<StoreOrderFulfillment['lines'][number]>('OrderFulfillmentLine')
  .implement({
    description: 'Units of an order line in a shipment.',
    fields: (t) => ({
      orderLineId: t.exposeID('orderLineId'),
      quantity: t.exposeInt('quantity'),
    }),
  });

const OrderFulfillmentType = builder
  .objectRef<StoreOrderFulfillment>('OrderFulfillment')
  .implement({
    description: 'A shipment of an order from one location (P4-07).',
    fields: (t) => ({
      id: t.exposeID('id'),
      locationId: t.exposeID('locationId'),
      carrier: t.exposeString('carrier', { nullable: true }),
      trackingNumber: t.exposeString('trackingNumber', { nullable: true }),
      status: t.expose('status', { type: ShipmentStatusEnum }),
      createdAt: t.expose('createdAt', { type: 'DateTime' }),
      deliveredAt: t.expose('deliveredAt', { type: 'DateTime', nullable: true }),
      lines: t.field({
        type: [OrderFulfillmentLineType],
        resolve: (shipment) => [...shipment.lines],
      }),
      carrierAppId: t.exposeID('carrierAppId', {
        nullable: true,
        description: 'The shipping app its label was bought from (P5-08).',
      }),
      trackingUrl: t.exposeString('trackingUrl', { nullable: true }),
      labelUrl: t.exposeString('labelUrl', { nullable: true }),
      labelCost: t.field({
        type: 'MinorAmount',
        nullable: true,
        resolve: (shipment) => shipment.labelCost,
      }),
      trackingStatus: t.field({
        type: ShipmentTrackingStatusEnum,
        nullable: true,
        resolve: (shipment) => shipment.trackingStatus,
      }),
      trackingUpdatedAt: t.expose('trackingUpdatedAt', { type: 'DateTime', nullable: true }),
      codAmount: t.field({
        type: 'MinorAmount',
        nullable: true,
        description: 'The cash the courier collects with it.',
        resolve: (shipment) => shipment.codAmount,
      }),
      remittedAt: t.expose('remittedAt', { type: 'DateTime', nullable: true }),
      remittanceBatch: t.exposeString('remittanceBatch', { nullable: true }),
    }),
  });

const ShipmentTrackingStatusEnum = builder.enumType('ShipmentTrackingStatus', {
  values: SHIPMENT_TRACKING_STATUSES,
});

/** The label quotes of a shipment (screen 57). */
interface OrderLabelQuotes {
  readonly codAmount: number | null;
  readonly quotes: readonly CarrierLabelQuote[];
}

const CarrierLabelQuoteType = builder.objectRef<CarrierLabelQuote>('CarrierLabelQuote').implement({
  description: 'A connected carrier’s price for a shipment’s label, by service.',
  fields: (t) => ({
    appId: t.exposeID('appId'),
    appName: t.exposeString('appName'),
    service: t.exposeString('service'),
    serviceName: t.exposeString('serviceName'),
    amount: t.field({ type: 'MinorAmount', resolve: (quote) => quote.amount }),
    currency: t.exposeString('currency'),
    minDays: t.exposeInt('minDays', { nullable: true }),
    maxDays: t.exposeInt('maxDays', { nullable: true }),
  }),
});

const OrderLabelQuotesType = builder.objectRef<OrderLabelQuotes>('OrderLabelQuotes').implement({
  description: 'What each connected carrier charges for the label, and the cash to collect.',
  fields: (t) => ({
    codAmount: t.field({
      type: 'MinorAmount',
      nullable: true,
      description: 'The cash the courier collects (a cash-on-delivery order not paid yet).',
      resolve: (quotes) => quotes.codAmount,
    }),
    quotes: t.field({ type: [CarrierLabelQuoteType], resolve: (quotes) => [...quotes.quotes] }),
  }),
});

const CodShipmentType = builder.objectRef<CodShipmentRecord>('CodShipment').implement({
  description: 'A cash-on-delivery shipment on the payouts page (screen 70).',
  fields: (t) => ({
    fulfillmentId: t.exposeID('fulfillmentId'),
    orderId: t.exposeID('orderId'),
    orderNumber: t.exposeInt('orderNumber'),
    carrier: t.exposeString('carrier', { nullable: true }),
    trackingNumber: t.exposeString('trackingNumber', { nullable: true }),
    amount: t.field({ type: 'MinorAmount', resolve: (row) => row.amount }),
    currency: t.exposeString('currency'),
    deliveredAt: t.expose('deliveredAt', { type: 'DateTime', nullable: true }),
    remittedAt: t.expose('remittedAt', { type: 'DateTime', nullable: true }),
    remittanceBatch: t.exposeString('remittanceBatch', { nullable: true }),
  }),
});

const CodRemittanceOverviewType = builder
  .objectRef<CodRemittanceOverview>('CodRemittanceOverview')
  .implement({
    description: 'The couriers’ cash: delivered and not remitted yet, and the latest shipments.',
    fields: (t) => ({
      waiting: t.field({
        type: [
          builder.objectRef<CodRemittanceOverview['waiting'][number]>('CodWaitingTotal').implement({
            fields: (f) => ({
              currency: f.exposeString('currency'),
              amount: f.field({ type: 'MinorAmount', resolve: (row) => row.amount }),
              count: f.exposeInt('count'),
            }),
          }),
        ],
        resolve: (overview) => [...overview.waiting],
      }),
      shipments: t.field({
        type: [CodShipmentType],
        resolve: (overview) => [...overview.shipments],
      }),
    }),
  });

const OrderFulfillmentLineInputType = builder.inputType('OrderFulfillmentLineInput', {
  fields: (t) => ({
    orderLineId: t.id({ required: true }),
    quantity: t.int({ required: true }),
  }),
});

const OrderFulfillmentLabelInputType = builder.inputType('OrderFulfillmentLabelInput', {
  description: 'A label to buy from a connected shipping app (P5-08, screen 57).',
  fields: (t) => ({
    appId: t.id({ required: true }),
    service: t.string({ required: true }),
    packageId: t.id(),
    weightGrams: t.int({ required: true }),
    idempotencyKey: t.string({ required: true }),
  }),
});

const OrderFulfillmentInputType = builder.inputType('OrderFulfillmentInput', {
  fields: (t) => ({
    locationId: t.id({ required: true }),
    lines: t.field({ type: [OrderFulfillmentLineInputType], required: true }),
    carrier: t.string(),
    trackingNumber: t.string(),
    label: t.field({ type: OrderFulfillmentLabelInputType }),
    notifyCustomer: t.boolean(),
  }),
});

const OrderEventType = builder.objectRef<StoreOrderEvent>('OrderEvent').implement({
  description: 'An event of an order’s timeline, or a team note.',
  fields: (t) => ({
    id: t.exposeID('id'),
    kind: t.expose('kind', { type: OrderEventKindEnum }),
    actorType: t.expose('actorType', { type: OrderEventActorEnum }),
    actorName: t.exposeString('actorName', { nullable: true }),
    note: t.exposeString('note', { nullable: true }),
    createdAt: t.expose('createdAt', { type: 'DateTime' }),
  }),
});

const StoreOrderType = builder.objectRef<StoreOrder>('StoreOrder').implement({
  description: 'An order with its lines and timeline (screen 17).',
  fields: (t) => ({
    id: t.exposeID('id'),
    number: t.exposeInt('number'),
    status: t.expose('status', { type: OrderStatusEnum }),
    paymentMethod: t.expose('paymentMethod', { type: PaymentMethodEnum }),
    paymentStatus: t.expose('paymentStatus', { type: PaymentStatusEnum }),
    currency: t.exposeString('currency'),
    totals: t.field({ type: OrderTotalsType, resolve: (order) => order.totals }),
    // The contact, masked for a role that hides customers' contact (P4-11).
    email: t.string({
      nullable: true,
      resolve: async (order, _args, context) =>
        (await applyViewerContactLimit(context, order.storeId, { email: order.email })).email,
    }),
    phone: t.string({
      resolve: async (order, _args, context) =>
        (await applyViewerContactLimit(context, order.storeId, { phone: order.phone })).phone,
    }),
    shippingAddress: t.field({
      type: CustomerAddressValueType,
      resolve: (order, _args, context) =>
        applyViewerContactLimit(context, order.storeId, order.shippingAddress),
    }),
    shippingRate: t.field({ type: OrderShippingRateType, resolve: (order) => order.shippingRate }),
    note: t.exposeString('note', { nullable: true }),
    marketingConsent: t.exposeBoolean('marketingConsent'),
    locale: t.exposeString('locale'),
    lines: t.field({ type: [OrderLineType], resolve: (order) => [...order.lines] }),
    customerId: t.exposeID('customerId', { nullable: true }),
    fulfillmentStatus: t.expose('fulfillmentStatus', { type: FulfillmentStatusEnum }),
    fulfillments: t.field({
      type: [OrderFulfillmentType],
      resolve: (order) => [...order.fulfillments],
    }),
    returns: t.field({ type: [OrderReturnType], resolve: (order) => [...order.returns] }),
    refunds: t.field({ type: [OrderRefundType], resolve: (order) => [...order.refunds] }),
    refunded: t.expose('refunded', { type: 'MinorAmount' }),
    events: t.field({ type: [OrderEventType], resolve: (order) => [...order.events] }),
    createdAt: t.expose('createdAt', { type: 'DateTime' }),
    confirmedAt: t.expose('confirmedAt', { type: 'DateTime', nullable: true }),
    cancelledAt: t.expose('cancelledAt', { type: 'DateTime', nullable: true }),
  }),
});

const OrderListInputType = builder.inputType('OrderListInput', {
  fields: (t) => ({
    tab: t.field({ type: OrderListTabEnum }),
    search: t.string(),
    paymentMethod: t.field({ type: PaymentMethodEnum }),
    createdFrom: t.field({ type: 'DateTime' }),
    createdBefore: t.field({ type: 'DateTime' }),
    customerId: t.id(),
    page: t.int(),
    pageSize: t.int(),
  }),
});

const StoreOrderUsageType = builder.objectRef<StoreOrderUsage>('StoreOrderUsage').implement({
  description: 'The orders this month against the limit before verification (P5-03).',
  fields: (t) => ({
    ordersThisMonth: t.exposeInt('ordersThisMonth'),
    limit: t.exposeInt('limit', { nullable: true }),
  }),
});

const UnpaidOrderTotalType = builder.objectRef<UnpaidOrderTotal>('UnpaidOrderTotal').implement({
  description: 'Unpaid orders of one currency (payouts page, P5-07).',
  fields: (t) => ({
    currency: t.exposeString('currency'),
    count: t.exposeInt('count'),
    amount: t.expose('amount', { type: 'MinorAmount' }),
  }),
});

const SalesPeriodEnum = builder.enumType('SalesPeriod', {
  description: 'Today (since midnight in the merchant’s time zone), or the last 7 or 30 days.',
  values: SALES_PERIODS,
});

const StoreSalesFigureType = builder.objectRef<StoreSalesFigure>('StoreSalesFigure').implement({
  description: 'One currency’s sales in a period and the same-length period before (P6-03).',
  fields: (t) => ({
    currency: t.exposeString('currency'),
    orders: t.exposeInt('orders'),
    sales: t.expose('sales', { type: 'MinorAmount', description: 'Net: totals less refunds.' }),
    previousOrders: t.exposeInt('previousOrders'),
    previousSales: t.expose('previousSales', { type: 'MinorAmount' }),
    series: t.field({
      type: ['MinorAmount'],
      description: 'Net sales per bar: an hour each for today, a day each otherwise.',
      resolve: (figure) => figure.series,
    }),
  }),
});

/**
 * Adds the orders' queries and mutations to the schema.
 *
 * @returns The order's type, for the modules that add to it (card payments, P5-05).
 */
export function registerOrdersGraphql(): typeof StoreOrderType {
  const readScope = requireStoreArea('orders', 'view');
  const writeScope = requireStoreArea('orders', 'edit');
  registerOrderReturnsGraphql(StoreOrderType);
  builder.queryFields((t) => ({
    orderLabelQuotes: t.field({
      type: OrderLabelQuotesType,
      description: 'Prices a shipment’s label with each connected carrier (screen 57).',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        orderId: t.arg.id({ required: true }),
        locationId: t.arg.id({ required: true }),
        packageId: t.arg.id(),
        weightGrams: t.arg.int({ required: true }),
      },
      resolve: (_root, { storeId, orderId, locationId, packageId, weightGrams }, context) =>
        readOrderLabelQuotes(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
          orderId,
          { locationId, packageId: packageId ?? null, weightGrams },
          {
            database: context.database,
            cipher: context.cipher,
            carriers: context.shippingApps.carriers,
            webhookBaseUrl: context.paymentApps.webhookBaseUrl,
          },
        ).catch(rethrowAsGraphqlError),
    }),
    storeCodRemittances: t.field({
      type: CodRemittanceOverviewType,
      description: 'The couriers’ cash not remitted yet, and the latest COD shipments (70).',
      authScopes: requireStoreArea('payouts', 'view'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        readCodRemittanceOverview(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError),
    }),
    storeOrders: t.field({
      type: OrderListPageType,
      description: 'A page of the store’s orders (screen 14).',
      authScopes: readScope,
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: OrderListInputType }),
      },
      resolve: (_root, { storeId, input }, context) =>
        listStoreOrders(context.database, requireViewer(context).viewer.userId, storeId, {
          ...(input?.tab ? { tab: input.tab } : {}),
          ...(input?.search ? { search: input.search } : {}),
          ...(input?.paymentMethod ? { paymentMethod: input.paymentMethod } : {}),
          ...(input?.createdFrom ? { createdFrom: input.createdFrom } : {}),
          ...(input?.createdBefore ? { createdBefore: input.createdBefore } : {}),
          ...(input?.customerId ? { customerId: input.customerId } : {}),
          ...(input?.page ? { page: input.page } : {}),
          ...(input?.pageSize ? { pageSize: input.pageSize } : {}),
        }).catch(rethrowAsGraphqlError),
    }),
    storeSales: t.field({
      type: [StoreSalesFigureType],
      description: 'The store’s sales for a period, per currency (screen 213, P6-03).',
      authScopes: readScope,
      args: {
        storeId: t.arg.id({ required: true }),
        period: t.arg({ type: SalesPeriodEnum, required: true }),
        timeZone: t.arg.string({ required: true }),
      },
      resolve: (_root, { storeId, period, timeZone }, context) =>
        readStoreSales(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
          period,
          timeZone,
        ).catch(rethrowAsGraphqlError),
    }),
    unpaidOrderTotals: t.field({
      type: [UnpaidOrderTotalType],
      description: 'Orders waiting for their payment by a method, per currency (screen 70).',
      authScopes: readScope,
      args: {
        storeId: t.arg.id({ required: true }),
        paymentMethod: t.arg({ type: PaymentMethodEnum, required: true }),
      },
      resolve: (_root, { storeId, paymentMethod }, context) =>
        sumUnpaidStoreOrders(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
          paymentMethod,
        ).catch(rethrowAsGraphqlError),
    }),
    storeOrderUsage: t.field({
      type: StoreOrderUsageType,
      description: 'The store’s orders this month against its limit before verification (150).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        readStoreOrderUsage(context.database, requireViewer(context).viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        ),
    }),
    storeOrder: t.field({
      type: StoreOrderType,
      description: 'An order with its lines and timeline (screen 17).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }), orderId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, orderId }, context) =>
        findStoreOrder(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
          orderId,
        ).catch(rethrowAsGraphqlError),
    }),
  }));
  builder.mutationFields((t) => ({
    markOrderPaid: t.field({
      type: StoreOrderType,
      description: 'Marks a bank-transfer order paid once the money arrived.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), orderId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, orderId }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            markOrderPaid(
              database,
              { userId, name: requireViewer(context).viewer.name },
              storeId,
              orderId,
            ),
          (order) => ({
            action: 'order.markedPaid',
            details: { orderNumber: String(order.number) },
          }),
        ),
    }),
    confirmOrderManually: t.field({
      type: StoreOrderType,
      description: 'Confirms a cash-on-delivery order without the shopper’s code.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), orderId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, orderId }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            confirmOrderManually(
              database,
              { userId, name: requireViewer(context).viewer.name },
              storeId,
              orderId,
            ),
          (order) => ({
            action: 'order.confirmed',
            details: { orderNumber: String(order.number) },
          }),
        ),
    }),
    cancelOrder: t.field({
      type: StoreOrderType,
      description: 'Cancels an order with a reason; its reserved units go back on sale.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        orderId: t.arg.id({ required: true }),
        reason: t.arg.string({ required: true }),
      },
      resolve: (_root, { storeId, orderId, reason }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            cancelOrder(
              database,
              { userId, name: requireViewer(context).viewer.name },
              storeId,
              orderId,
              reason,
            ),
          (order) => ({
            action: 'order.cancelled',
            details: { orderNumber: String(order.number) },
          }),
        ),
    }),
    createOrderFulfillment: t.field({
      type: StoreOrderType,
      description: 'Ships units of a confirmed order from one of the store’s locations.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        orderId: t.arg.id({ required: true }),
        input: t.arg({ type: OrderFulfillmentInputType, required: true }),
      },
      resolve: (_root, { storeId, orderId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            createOrderFulfillment(
              database,
              { userId, name: requireViewer(context).viewer.name },
              storeId,
              orderId,
              {
                locationId: input.locationId,
                lines: input.lines.map((line) => ({
                  orderLineId: line.orderLineId,
                  quantity: line.quantity,
                })),
                ...(input.carrier ? { carrier: input.carrier } : {}),
                ...(input.trackingNumber ? { trackingNumber: input.trackingNumber } : {}),
                ...(input.label
                  ? {
                      label: {
                        appId: input.label.appId,
                        service: input.label.service,
                        packageId: input.label.packageId ?? null,
                        weightGrams: input.label.weightGrams,
                        idempotencyKey: input.label.idempotencyKey,
                      },
                    }
                  : {}),
                ...(typeof input.notifyCustomer === 'boolean'
                  ? { notifyCustomer: input.notifyCustomer }
                  : {}),
              },
              {
                database,
                cipher: context.cipher,
                carriers: context.shippingApps.carriers,
                webhookBaseUrl: context.paymentApps.webhookBaseUrl,
              },
            ),
          (order) => ({
            action: 'order.fulfilled',
            details: { orderNumber: String(order.number) },
          }),
        ),
    }),
    markFulfillmentDelivered: t.field({
      type: StoreOrderType,
      description: 'Marks a shipment delivered; a cash-on-delivery order delivered whole is paid.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        orderId: t.arg.id({ required: true }),
        fulfillmentId: t.arg.id({ required: true }),
      },
      resolve: (_root, { storeId, orderId, fulfillmentId }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            markFulfillmentDelivered(
              database,
              { userId, name: requireViewer(context).viewer.name },
              storeId,
              orderId,
              fulfillmentId,
            ),
          (order) => ({
            action: 'order.delivered',
            details: { orderNumber: String(order.number) },
          }),
        ),
    }),
    addOrderNote: t.field({
      type: StoreOrderType,
      description: 'Writes a team note in an order’s timeline; the shopper never sees it.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        orderId: t.arg.id({ required: true }),
        note: t.arg.string({ required: true }),
      },
      resolve: (_root, { storeId, orderId, note }, context) => {
        const { viewer } = requireViewer(context);
        return addOrderNote(
          context.database,
          { userId: viewer.userId, name: viewer.name },
          storeId,
          orderId,
          note,
        ).catch(rethrowAsGraphqlError);
      },
    }),
  }));
  return StoreOrderType;
}
