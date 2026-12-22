/**
 * Public entry of the notifications module (P4-02b): the router, the channels and their
 * configuration.
 * @module notifications
 */
export * from './rules.ts';
export {
  NotificationSendError,
  createEmailChannel,
  createLocalMessageChannel,
  type NotificationChannel,
  type NotificationMessage,
  type WhatsappTemplateMessage,
} from './channels.ts';
export { createMetaWhatsappChannel, type MetaWhatsappOptions } from './meta-whatsapp.ts';
export {
  NotificationLimitError,
  listNotificationSends,
  sendNotification,
  type NotificationRequest,
  type NotificationResult,
  type NotificationRouterDeps,
  type NotificationSendEntry,
} from './router.ts';
export {
  createNotificationChannels,
  readNotificationsConfig,
  type NotificationsConfig,
} from './config.ts';
export { notificationSends } from './schema.ts';
