/**
 * The customers module's refusals (P4-08): no store or customer, no right, an archived store,
 * a malformed input naming the field, and the shopper's sign-in code (sent too soon or too
 * often, not delivered, wrong, expired, or tried too many times).
 * @module customers
 */
import { ServiceError } from '../../errors.ts';

/** Why a customers request was refused. */
export type CustomerErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'INVALID_STATE'
  | 'VALIDATION'
  // The shopper's sign-in code (P4-08c).
  | 'TOO_SOON'
  | 'LIMIT_REACHED'
  | 'SEND_FAILED'
  | 'CODE_INVALID'
  | 'CODE_EXPIRED'
  | 'CODE_LOCKED';

/** A refused customers request. */
export class CustomerError extends ServiceError<CustomerErrorCode> {}
