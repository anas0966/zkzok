/**
 * The online store's refusals (P3-03): always a malformed input, naming the field.
 * @module online-store
 */
import { ServiceError } from '../../errors.ts';

/** Why the online store refused a request (always a malformed input). */
export type OnlineStoreErrorCode = 'VALIDATION';

/** A refused online store request, naming the field. */
export class OnlineStoreError extends ServiceError<OnlineStoreErrorCode> {}
