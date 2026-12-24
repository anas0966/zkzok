/**
 * The cart's refusals (P4-04): no store or cart, a variant not on sale, too many lines, or a
 * malformed input naming the field.
 * @module cart
 */
import { ServiceError } from '../../errors.ts';

/** Why a cart request was refused. */
export type CartErrorCode =
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'OUT_OF_STOCK'
  | 'LIMIT_REACHED'
  // The admin's started checkouts (P4-10b).
  | 'FORBIDDEN'
  | 'ARCHIVED';

/** A refused cart request. */
export class CartError extends ServiceError<CartErrorCode> {}
