/**
 * The verification's refusals (P5-03): no access, nothing to read or change, a step changed
 * after submission, an incomplete submission naming what is missing, a file that is not a
 * document, or a malformed input naming its field.
 * @module verification
 */
import { ServiceError } from '../../errors.ts';

/** Why a verification request was refused. */
export type VerificationErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ARCHIVED'
  | 'VALIDATION'
  | 'LOCKED'
  | 'INCOMPLETE'
  | 'INVALID_FILE'
  | 'INVALID_STATE';

/** A refused verification request. */
export class VerificationError extends ServiceError<VerificationErrorCode> {}
