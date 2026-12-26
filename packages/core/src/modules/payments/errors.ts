/**
 * The payments module's refusals (P5-05).
 * @module payments
 */
import { ServiceError } from '../../errors.ts';

/** Why a payment request was refused. */
export type PaymentErrorCode =
  'NOT_FOUND' | 'INVALID_STATE' | 'UNAVAILABLE' | 'INVALID_SIGNATURE' | 'VALIDATION';

/** A refused payment request. */
export class PaymentError extends ServiceError<PaymentErrorCode> {}
