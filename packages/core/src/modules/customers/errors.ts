/**
 * The customers module's refusals (P4-08): no store or customer, no right, an archived store,
 * a malformed input naming the field, and a full address book.
 * @module customers
 */
import { ServiceError } from '../../errors.ts';

/** Why a customers request was refused. */
export type CustomerErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'INVALID_STATE' | 'VALIDATION';

/** A refused customers request. */
export class CustomerError extends ServiceError<CustomerErrorCode> {}
