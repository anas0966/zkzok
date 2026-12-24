/**
 * The notification settings' refusals (P4-09): no store, no right, an archived store, or a
 * message's text that cannot be kept (naming its language and part, `ar.subject`).
 * @module notifications
 */
import { ServiceError } from '../../errors.ts';

/** Why a notification settings request was refused. */
export type NotificationSettingsErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'ARCHIVED' | 'VALIDATION';

/** A refused notification settings request. */
export class NotificationSettingsError extends ServiceError<NotificationSettingsErrorCode> {}
