/**
 * Public entry of the orders module (P4-05): the checkout's quote, placing an order, the
 * cash-on-delivery code and the order's page. The admin's orders come in P4-06.
 * @module orders
 */
export {
  ORDER_LIST_TABS,
  addOrderNote,
  cancelExpiredOrders,
  cancelOrder,
  confirmOrderManually,
  findStoreOrder,
  listStoreOrders,
  markOrderPaid,
  startOrderExpiryChecker,
  type OrderListItem,
  type OrderListPage,
  type OrderListQuery,
  type OrderListTab,
  type OrderMember,
  type StoreOrder,
  type StoreOrderEvent,
  type StoreOrderFulfillment,
} from './admin.ts';
export {
  createOrderFulfillment,
  markFulfillmentDelivered,
  type OrderFulfillmentInput,
} from './fulfillment.ts';
export { OrderError, type OrderErrorCode } from './errors.ts';
export {
  CODE_LIFETIME_MINUTES,
  CODE_RESEND_SECONDS,
  MAX_CODE_ATTEMPTS,
  FULFILLMENT_STATUSES,
  ORDER_EVENT_KINDS,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  type CheckoutDetailsInput,
  type OrderEventKind,
  type OrderStatus,
  type OrderTotals,
  type PaymentMethod,
} from './rules.ts';
export {
  orderAllocations,
  orderConfirmationCodes,
  orderEvents,
  orderFulfillmentLines,
  orderFulfillments,
  orderLines,
  orders,
  storeOrderCounters,
  type OrderAddress,
  type OrderShippingRate,
} from './schema.ts';
export {
  confirmOrderWithCode,
  createOrderKeys,
  createOrder,
  calculateCheckoutQuote,
  readOrderByTrackingToken,
  sendOrderConfirmationCode,
  type CheckoutBlock,
  type CheckoutPayment,
  type CheckoutQuote,
  type CheckoutRate,
  type CheckoutSelection,
  type ConfirmationCodeSent,
  type OrderDependencies,
  type OrderView,
  type PlaceOrderInput,
  type PlacedOrder,
} from './service.ts';
export { registerOrdersGraphql } from './graphql.ts';
