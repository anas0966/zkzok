/**
 * The apps module's refusals (P5-02): no access, an unknown app or plan, an app installed
 * twice, or an archived store.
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
  | 'VERIFICATION_REQUIRED';

/** A refused apps request. */
export class AppError extends ServiceError<AppErrorCode> {}
