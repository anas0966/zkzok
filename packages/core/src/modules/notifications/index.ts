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
export {
  memberAlertPreferences,
  messageDeliveries,
  notificationSends,
  storeMessageSettings,
} from './schema.ts';
export { NotificationSettingsError, type NotificationSettingsErrorCode } from './errors.ts';
export {
  CUSTOMER_MESSAGES,
  DEFAULT_MESSAGE_CHANNELS,
  MESSAGE_CATALOGS,
  MESSAGE_TEXT_FIELDS,
  MESSAGE_TEXT_LIMITS,
  MESSAGE_VARIABLES,
  STAFF_ALERTS,
  parseMessageTexts,
  readMessageText,
  renderMessageText,
  type CustomerMessage,
  type MessageCatalog,
  type MessageTextField,
  type MessageTexts,
  type StaffAlert,
} from './messages.ts';
export {
  STAFF_ALERT_AREAS,
  listAlertOptOuts,
  listMemberAlertPreferences,
  listStoreMessageSettings,
  readStoreMessageSetting,
  reserveMessageDelivery,
  saveMemberAlertPreference,
  saveStoreMessageSetting,
  type MemberAlertPreference,
  type StoreMessageSetting,
  type StoreMessageSettingInput,
} from './settings.ts';
