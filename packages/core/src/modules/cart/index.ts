/**
 * Public entry of the cart module (P4-04, ADR-0027): a shopper's cart in a store, its rules,
 * and its tables (read by other modules only through this file).
 * @module cart
 */
export { CartError, type CartErrorCode } from './errors.ts';
export * from './rules.ts';
export {
  cartCheckouts,
  cartLines,
  cartReminderOptOuts,
  carts,
  storeCartRecovery,
} from './schema.ts';
export {
  addCartLine,
  deleteCartByToken,
  listCartShippingRates,
  readCart,
  saveCartNote,
  updateCartLineQuantity,
  type CartLineAdded,
  type CartShippingEstimate,
  type PricedCart,
} from './service.ts';
export {
  CART_REMINDER_EVENT,
  applyCartCheckoutOrder,
  applyCartReminderOptOut,
  createCartRecoveryKey,
  createCartRecoveryToken,
  hashCartReminderContact,
  listDueCartReminders,
  readCartReminder,
  requestCartReminder,
  requestDueCartReminders,
  restoreCartFromReminder,
  saveCartCheckoutContact,
  saveCartReminderChannel,
  startCartReminderChecker,
  type CartCheckoutContactInput,
  type CartCheckoutDependencies,
  type CartReminder,
  type RestoredCart,
} from './checkouts.ts';
