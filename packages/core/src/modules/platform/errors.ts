/**
 * The platform admin's refusals (P5-04).
 * @module platform
 */
import { ServiceError } from '../../errors.ts';

/** Why the platform refused a request. */
export type PlatformErrorCode =
  'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION' | 'INVALID_STATE' | 'INCOMPLETE';

/** A refused platform request. `FORBIDDEN` says nothing of who is staff. */
export class PlatformError extends ServiceError<PlatformErrorCode> {}
