/**
 * The checkout module's refusals (P4-03b): no access, or a malformed input naming the field.
 * @module checkout
 */
import { ServiceError } from '../../errors.ts';

/** Why a checkout or payment settings request was refused. */
export type CheckoutErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'ARCHIVED' | 'VALIDATION';

/** A refused checkout or payment settings request. */
export class CheckoutError extends ServiceError<CheckoutErrorCode> {}
