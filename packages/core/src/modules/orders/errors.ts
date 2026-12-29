/**
 * The orders module's refusals (P4-05): no store, cart or order; a malformed input naming the
 * field; stock, shipping or payment the order cannot have; the market's currency; and the
 * cash-on-delivery code's refusals.
 * @module orders
 */
import { ServiceError } from '../../errors.ts';

/** Why a checkout or order request was refused. */
export type OrderErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ARCHIVED'
  | 'VALIDATION'
  | 'EMPTY_CART'
  | 'OUT_OF_STOCK'
  | 'CURRENCY_UNSUPPORTED'
  | 'SHIPPING_UNAVAILABLE'
  | 'PAYMENT_UNAVAILABLE'
  | 'INVALID_STATE'
  | 'CODE_INVALID'
  | 'CODE_EXPIRED'
  | 'CODE_LOCKED'
  | 'TOO_SOON'
  | 'LIMIT_REACHED'
  | 'SEND_FAILED'
  /** Closed for its subscription: checkout takes no order (P5-12). */
  | 'STORE_CLOSED'
  /** Before verification, the store took its 50 orders this month (P5-03). */
  | 'ORDER_LIMIT_REACHED'
  /** The carrier refused the label or could not be reached; nothing shipped (P5-08). */
  | 'CARRIER_FAILED';

/** A refused checkout or order request. */
export class OrderError extends ServiceError<OrderErrorCode> {}
