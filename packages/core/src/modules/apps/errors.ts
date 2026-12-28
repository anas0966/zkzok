/**
 * The apps module's refusals (P5-02): no access, an unknown app or plan, an app installed
 * twice, or an archived store; and a connection's refusals (ADR-0032).
 * @module apps
 */
import { ServiceError } from '../../errors.ts';

/** Why an apps request was refused. */
export type AppErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ARCHIVED'
  | 'VALIDATION'
  | 'ALREADY_INSTALLED'
  | 'VERIFICATION_REQUIRED'
  /** No connector for the app in this environment (ADR-0032). */
  | 'UNAVAILABLE'
  /** The provider refused the merchant's keys. */
  | 'CREDENTIALS_INVALID'
  /** A test key in live mode, or the other way round. */
  | 'MODE_MISMATCH'
  /** The provider could not be reached; nothing was saved. */
  | 'PROVIDER_UNREACHABLE';

/** A refused apps request. */
export class AppError extends ServiceError<AppErrorCode> {}
