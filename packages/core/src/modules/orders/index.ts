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
  collectStoreOrder,
  confirmOrderManually,
  findStoreOrder,
  listStoreOrders,
  sumUnpaidStoreOrders,
  type UnpaidOrderTotal,
  markOrderPaid,
  requireOrdersAccess,
  startOrderExpiryChecker,
  type OrderListItem,
  type OrderListPage,
  type OrderListQuery,
  type OrderListTab,
  type OrderMember,
  type StoreOrder,
  type StoreOrderEvent,
  type StoreOrderFulfillment,
  type StoreOrderRefund,
  type StoreOrderReturn,
} from './admin.ts';
export {
  createOrderFulfillment,
  readOrderLabelQuotes,
  markFulfillmentDelivered,
  type OrderFulfillmentInput,
  listOrderFulfillmentLocations,
  type OrderFulfillmentLocation,
} from './fulfillment.ts';
export {
  findStoreReturn,
  listStoreReturns,
  type ReturnListItem,
  type ReturnListPage,
  type ReturnListQuery,
} from './returns-admin.ts';
export {
  approveOrderReturn,
  closeOrderReturn,
  createOrderReturn,
  rejectOrderReturn,
  markOrderReturnReceived,
  type OrderReturnInput,
} from './returns.ts';
export {
  createOrderRefund,
  resolveOrderRefund,
  applyOrderRefundResult,
  type OrderRefundInput,
} from './refunds.ts';
export {
  applyCardPaymentToOrder,
  readCardOrderForPayment,
  recordCardPaymentFailure,
  type CardOrderFacts,
  type CardPaymentOutcome,
} from './card-payments.ts';
export { OrderError, type OrderErrorCode } from './errors.ts';
export {
  CODE_LIFETIME_MINUTES,
  CODE_RESEND_SECONDS,
  MAX_CODE_ATTEMPTS,
  FULFILLMENT_STATUSES,
  PAYMENT_STATUSES,
  REFUND_METHODS,
  REFUND_STATUSES,
  RETURN_STATUSES,
  calculateRefundAmount,
  ORDER_EVENT_KINDS,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  type CheckoutDetailsInput,
  type OrderEventKind,
  type OrderStatus,
  type OrderTotals,
  type PaymentMethod,
  createTrackingToken,
} from './rules.ts';
export {
  orderAllocations,
  orderConfirmationCodes,
  orderEvents,
  orderFulfillmentLines,
  orderFulfillments,
  orderLines,
  orderRefundLines,
  orderRefunds,
  orderReturnLines,
  orderReturns,
  orders,
  storeOrderCounters,
  type OrderAddress,
  type OrderShippingRate,
} from './schema.ts';
export {
  confirmOrderWithCode,
  createOrderKeys,
  createOrder,
  findOrderIdByTrackingToken,
  moveOrderToCashOnDelivery,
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
export { readOrderUsageInContext, readStoreOrderUsage, type StoreOrderUsage } from './limits.ts';
export { registerOrdersGraphql } from './graphql.ts';
export {
  CUSTOMER_ORDERS_PAGE_SIZE,
  listCustomerOrders,
  readCustomerOrder,
  requestCustomerOrderReturn,
  type CustomerOrder,
  type CustomerOrderListItem,
  type CustomerOrderPage,
  type CustomerReturnInput,
} from './customer-orders.ts';
export {
  applyShipmentRemittance,
  applyShipmentTracking,
  readCodRemittanceOverview,
  type CodRemittanceOverview,
  type CodShipmentRecord,
  type ShipmentTrackingInput,
} from './shipments.ts';
export {
  SALES_BARS,
  SALES_PERIODS,
  buildSalesWindows,
  readStoreSales,
  type SalesPeriod,
  type SalesWindow,
  type StoreSalesFigure,
} from './sales.ts';
export { listOrderActions, type OrderAction } from './actions.ts';
