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
  createWhatsappSetup,
  DISABLED_WHATSAPP_SETUP,
  readNotificationsConfig,
  type NotificationsConfig,
} from './config.ts';
// The stores' own WhatsApp numbers (P5-10, ADR-0033).
export {
  buildSimulatedWhatsappWebhook,
  createSimulatedMetaGraph,
  createSimulatedMetaSecrets,
  SIMULATED_LATEST_MESSAGE,
  SIMULATED_WHATSAPP_NUMBER,
  type SimulatedMetaGraph,
  type SimulatedMetaGraphState,
  type SimulatedWhatsappEvents,
} from './simulated-meta-graph.ts';
export {
  createWhatsappConnector,
  readWhatsappNumberCredentials,
  type WhatsappConnectorOptions,
  type WhatsappNumberCredentials,
  type WhatsappSetup,
} from './whatsapp-connector.ts';
export {
  MetaGraphError,
  requestMetaGraph,
  type MetaGraphOptions,
  type MetaGraphRequest,
} from './whatsapp-graph.ts';
export {
  createStoreWhatsappChannel,
  PLATFORM_NUMBER_REFUSED_PURPOSES,
  type StoreWhatsappNumbers,
} from './whatsapp-numbers.ts';
export {
  applyWhatsappTemplateStatus,
  buildWhatsappTemplateRequest,
  isWhatsappTemplateApproved,
  listWhatsappTemplates,
  PLATFORM_WHATSAPP_TEMPLATES,
  readLinkSuffix,
  readWhatsappTemplateStatus,
  retryWhatsappTemplates,
  submitWhatsappTemplates,
  WHATSAPP_TEMPLATE_LANGUAGES,
  WHATSAPP_TEMPLATE_STATUSES,
  type WhatsappTemplateDefinition,
  type WhatsappTemplateDependencies,
  type WhatsappTemplateLanguage,
  type WhatsappTemplateStatus,
  type WhatsappTemplateView,
} from './whatsapp-templates.ts';
export {
  handleWhatsappWebhook,
  META_SIGNATURE_HEADER,
  readMetaWebhookChallenge,
  signMetaWebhookBody,
  verifyMetaWebhookSignature,
  type WhatsappWebhookResult,
} from './whatsapp-webhook.ts';
export {
  memberAlertPreferences,
  messageDeliveries,
  notificationSends,
  storeMessageSettings,
  whatsappTemplates,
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
export {
  listWhatsappSends,
  WHATSAPP_DELIVERY_STATUSES,
  type WhatsappDeliveryStatus,
  type WhatsappSendView,
} from './whatsapp-sends.ts';
export {
  renderWhatsappSignupPage,
  WHATSAPP_SIGNUP_CHANNEL,
  type WhatsappSignupPage,
  type WhatsappSignupPageOptions,
} from './whatsapp-signup-page.ts';
