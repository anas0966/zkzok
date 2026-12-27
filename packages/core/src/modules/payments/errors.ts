/**
 * The payments module's refusals (P5-05).
 * @module payments
 */
import { ServiceError } from '../../errors.ts';

/** Why a payment request was refused. */
export type PaymentErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'INVALID_STATE'
  | 'UNAVAILABLE'
  | 'INVALID_SIGNATURE'
  | 'VALIDATION'
  // A merchant's keys (P5-06): refused by the provider, of the other mode, or not checked
  // because the provider could not be reached. Nothing is saved.
  | 'CREDENTIALS_INVALID'
  | 'MODE_MISMATCH'
  | 'PROVIDER_UNREACHABLE';

/** A refused payment request. */
export class PaymentError extends ServiceError<PaymentErrorCode> {}
