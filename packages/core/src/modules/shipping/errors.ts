/**
 * The shipping module's refusals (P4-03c): no access, a missing zone, too many zones, or a
 * malformed input naming the field (`rates.1.price`, `countries`…); and a carrier's refusals (P5-08).
 * @module shipping
 */
import { ServiceError } from '../../errors.ts';

/** Why a shipping request was refused. */
export type ShippingErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ARCHIVED'
  | 'VALIDATION'
  | 'LIMIT_REACHED'
  /** The shipping app is not connected to the store, or has no connector here (P5-08). */
  | 'CARRIER_UNAVAILABLE'
  /** The carrier refused the label or could not be reached; nothing was bought. */
  | 'CARRIER_FAILED'
  /** A webhook whose signature does not hold. */
  | 'INVALID_SIGNATURE';

/** A refused shipping request. */
export class ShippingError extends ServiceError<ShippingErrorCode> {}
