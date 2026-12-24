/**
 * The store's messages in the admin's GraphQL schema (P4-09; screen 47): the customer
 * messages' settings and their preview with "settings: view", saving one with "settings:
 * edit" (recorded in the activity log by name), and a member's own store alerts.
 * @module messages
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import {
  CUSTOMER_MESSAGES,
  STAFF_ALERTS,
  listMemberAlertPreferences,
  listStoreMessageSettings,
  saveMemberAlertPreference,
  saveStoreMessageSetting,
  type MemberAlertPreference,
  type MessageTexts,
  type StoreMessageSetting,
} from '../notifications/index.ts';
import { runStoreAudited } from '../stores/index.ts';
import type { RenderedMessageEmail } from './content.ts';
import { renderStoreMessagePreview } from './preview.ts';

const CustomerMessageEnum = builder.enumType('CustomerMessage', { values: CUSTOMER_MESSAGES });
const StaffAlertEnum = builder.enumType('StaffAlert', { values: STAFF_ALERTS });
const MessageLocaleEnum = builder.enumType('MessageLocale', { values: ['ar', 'en'] as const });

const MessageTextsType = builder.objectRef<MessageTexts>('MessageTexts').implement({
  description: 'A message’s texts in one language; an absent part keeps the platform’s.',
  fields: (t) => ({
    subject: t.exposeString('subject', { nullable: true }),
    heading: t.exposeString('heading', { nullable: true }),
    body: t.exposeString('body', { nullable: true }),
  }),
});

const StoreMessageSettingType = builder
  .objectRef<StoreMessageSetting>('StoreMessageSetting')
  .implement({
    description: 'A customer message’s channels and texts (screen 47).',
    fields: (t) => ({
      message: t.field({ type: CustomerMessageEnum, resolve: (setting) => setting.message }),
      emailEnabled: t.exposeBoolean('emailEnabled'),
      whatsappEnabled: t.exposeBoolean('whatsappEnabled'),
      ar: t.field({ type: MessageTextsType, resolve: (setting) => setting.texts.ar }),
      en: t.field({ type: MessageTextsType, resolve: (setting) => setting.texts.en }),
    }),
  });

const MemberAlertPreferenceType = builder
  .objectRef<MemberAlertPreference>('MemberAlertPreference')
  .implement({
    description: 'A store alert for the member asking: on or off, and whether it reaches them.',
    fields: (t) => ({
      alert: t.field({ type: StaffAlertEnum, resolve: (preference) => preference.alert }),
      enabled: t.exposeBoolean('enabled'),
      available: t.exposeBoolean('available'),
    }),
  });

const MessagePreviewType = builder.objectRef<RenderedMessageEmail>('MessagePreview').implement({
  description: 'A message’s email for a sample order.',
  fields: (t) => ({
    subject: t.exposeString('subject'),
    html: t.exposeString('html'),
  }),
});

const MessageTextsInput = builder.inputType('MessageTextsInput', {
  fields: (t) => ({
    subject: t.string(),
    heading: t.string(),
    body: t.string(),
  }),
});

const StoreMessageSettingInput = builder.inputType('StoreMessageSettingInput', {
  fields: (t) => ({
    emailEnabled: t.boolean({ required: true }),
    whatsappEnabled: t.boolean({ required: true }),
    ar: t.field({ type: MessageTextsInput }),
    en: t.field({ type: MessageTextsInput }),
  }),
});

/**
 * Reads a GraphQL texts input as a message's texts, without empty parts.
 *
 * @param input - The input.
 * @returns The texts.
 */
function readTextsInput(
  input:
    | {
        subject?: string | null | undefined;
        heading?: string | null | undefined;
        body?: string | null | undefined;
      }
    | null
    | undefined,
): MessageTexts {
  return {
    ...(input?.subject ? { subject: input.subject } : {}),
    ...(input?.heading ? { heading: input.heading } : {}),
    ...(input?.body ? { body: input.body } : {}),
  };
}

/**
 * Adds the store messages' queries and mutations to the schema.
 *
 * @returns Nothing.
 */
export function registerMessagesGraphql(): void {
  const readScope = requireStoreArea('settings', 'view');
  builder.queryFields((t) => ({
    storeMessageSettings: t.field({
      type: [StoreMessageSettingType],
      description: 'The store’s customer messages with their channels and texts (screen 47).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        listStoreMessageSettings(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError),
    }),
    storeMessagePreview: t.field({
      type: MessagePreviewType,
      description: 'A customer message’s email for a sample order, with the texts given.',
      authScopes: readScope,
      args: {
        storeId: t.arg.id({ required: true }),
        message: t.arg({ type: CustomerMessageEnum, required: true }),
        locale: t.arg({ type: MessageLocaleEnum, required: true }),
        texts: t.arg({ type: MessageTextsInput }),
      },
      resolve: (_root, { storeId, message, locale, texts }, context) =>
        renderStoreMessagePreview(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
          message,
          locale,
          readTextsInput(texts),
        ).catch(rethrowAsGraphqlError),
    }),
    storeAlertPreferences: t.field({
      type: [MemberAlertPreferenceType],
      description: 'The store’s alerts for the member asking.',
      authScopes: { signedIn: true },
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        listMemberAlertPreferences(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError),
    }),
  }));
  builder.mutationFields((t) => ({
    saveStoreMessageSetting: t.field({
      type: StoreMessageSettingType,
      description: 'Saves a customer message’s channels and texts.',
      authScopes: requireStoreArea('settings', 'edit'),
      args: {
        storeId: t.arg.id({ required: true }),
        message: t.arg({ type: CustomerMessageEnum, required: true }),
        input: t.arg({ type: StoreMessageSettingInput, required: true }),
      },
      resolve: (_root, { storeId, message, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            saveStoreMessageSetting(database, userId, storeId, message, {
              emailEnabled: input.emailEnabled,
              whatsappEnabled: input.whatsappEnabled,
              ...(input.ar || input.en
                ? { texts: { ar: readTextsInput(input.ar), en: readTextsInput(input.en) } }
                : {}),
            }),
          (setting) => ({ action: 'store.messageChanged', details: { message: setting.message } }),
        ),
    }),
    saveStoreAlertPreference: t.field({
      type: [MemberAlertPreferenceType],
      description: 'Turns one of the store’s alerts on or off for the member asking.',
      authScopes: { signedIn: true },
      args: {
        storeId: t.arg.id({ required: true }),
        alert: t.arg({ type: StaffAlertEnum, required: true }),
        enabled: t.arg.boolean({ required: true }),
      },
      resolve: (_root, { storeId, alert, enabled }, context) =>
        saveMemberAlertPreference(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
          alert,
          enabled,
        ).catch(rethrowAsGraphqlError),
    }),
  }));
}
