/**
 * The shipping module's refusals (P4-03c): no access, a missing zone, too many zones, or a
 * malformed input naming the field (`rates.1.price`, `countries`…).
 * @module shipping
 */
import { ServiceError } from '../../errors.ts';

/** Why a shipping request was refused. */
export type ShippingErrorCode =
  'NOT_FOUND' | 'FORBIDDEN' | 'ARCHIVED' | 'VALIDATION' | 'LIMIT_REACHED';

/** A refused shipping request. */
export class ShippingError extends ServiceError<ShippingErrorCode> {}
