/**
 * The store's messages in the admin's GraphQL schema (P4-09; screen 47): the customer
 * messages' settings and their preview with "settings: view", saving one with "settings:
 * edit" (recorded in the activity log by name), and a member's own store alerts. The store's
 * own WhatsApp number (P5-10): Embedded Signup's public settings and the templates' review
 * with "settings: view"; connecting the number and submitting templates again with "settings:
 * edit".
 * @module messages
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { AppConnectionType, connectApp, readAppConnectionDependencies } from '../apps/index.ts';
import { readStoreMessageOrigin } from '../domains/index.ts';
import {
  CUSTOMER_MESSAGES,
  NOTIFICATION_PURPOSES,
  STAFF_ALERTS,
  WHATSAPP_DELIVERY_STATUSES,
  WHATSAPP_TEMPLATE_STATUSES,
  listWhatsappSends,
  listWhatsappTemplates,
  retryWhatsappTemplates,
  submitWhatsappTemplates,
  type WhatsappSetup,
  type WhatsappSendView,
  type WhatsappTemplateView,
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

const WhatsappTemplateStatusEnum = builder.enumType('WhatsappTemplateStatus', {
  values: WHATSAPP_TEMPLATE_STATUSES,
});

const WhatsappTemplateType = builder.objectRef<WhatsappTemplateView>('WhatsappTemplate').implement({
  description: 'A platform template in the store’s own WhatsApp account, with Meta’s review.',
  fields: (t) => ({
    message: t.field({ type: CustomerMessageEnum, resolve: (template) => template.message }),
    name: t.exposeString('name'),
    language: t.field({ type: MessageLocaleEnum, resolve: (template) => template.language }),
    category: t.exposeString('category'),
    status: t.field({ type: WhatsappTemplateStatusEnum, resolve: (template) => template.status }),
    reason: t.exposeString('reason', { nullable: true }),
    updatedAt: t.expose('updatedAt', { type: 'DateTime' }),
  }),
});

const NotificationPurposeEnum = builder.enumType('NotificationPurpose', {
  values: NOTIFICATION_PURPOSES,
});

const WhatsappSendStatusEnum = builder.enumType('WhatsappSendStatus', {
  values: ['sent', 'failed'] as const,
});

const WhatsappDeliveryStatusEnum = builder.enumType('WhatsappDeliveryStatus', {
  values: WHATSAPP_DELIVERY_STATUSES,
});

const WhatsappSendType = builder.objectRef<WhatsappSendView>('WhatsappSend').implement({
  description: 'A WhatsApp message the store sent, with what Meta reported after (masked number).',
  fields: (t) => ({
    id: t.exposeID('id'),
    purpose: t.field({ type: NotificationPurposeEnum, resolve: (send) => send.purpose }),
    recipientMask: t.exposeString('recipientMask'),
    status: t.field({ type: WhatsappSendStatusEnum, resolve: (send) => send.status }),
    deliveryStatus: t.field({
      type: WhatsappDeliveryStatusEnum,
      nullable: true,
      resolve: (send) => send.deliveryStatus,
    }),
    sentAt: t.expose('sentAt', { type: 'DateTime' }),
    deliveryUpdatedAt: t.expose('deliveryUpdatedAt', { type: 'DateTime', nullable: true }),
  }),
});

const WhatsappSignupType = builder
  .objectRef<NonNullable<WhatsappSetup['signup']>>('WhatsappSignup')
  .implement({
    description: 'What the admin needs to open Meta’s Embedded Signup (public values).',
    fields: (t) => ({
      appId: t.exposeString('appId'),
      configId: t.exposeString('configId'),
      simulated: t.exposeBoolean('simulated'),
    }),
  });

/**
 * Reads the address the store's messages lead to, for the templates' link buttons.
 *
 * @param context - The request context.
 * @param storeId - The store.
 * @returns The store's address, or `null` while shoppers cannot reach it (in setup).
 */
async function readTemplateOrigin(
  context: Parameters<typeof readAppConnectionDependencies>[0],
  storeId: string,
): Promise<string | null> {
  const origin = await readStoreMessageOrigin(
    context.database,
    storeId,
    context.buildStorefrontUrl,
  );
  return origin?.storeUrl ?? null;
}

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
    whatsappSignup: t.field({
      type: WhatsappSignupType,
      nullable: true,
      description: 'Embedded Signup’s settings; null until the platform’s Meta app is set up.',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, _args, context) => context.messagingApps.whatsapp.signup,
    }),
    whatsappTemplates: t.field({
      type: [WhatsappTemplateType],
      description: 'The templates in the store’s own WhatsApp account, with Meta’s review.',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        listWhatsappTemplates(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError),
    }),
    whatsappSends: t.field({
      type: [WhatsappSendType],
      description: 'The store’s latest WhatsApp messages, newest first.',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        listWhatsappSends(context.database, requireViewer(context).viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        ),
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
    connectWhatsappNumber: t.field({
      type: AppConnectionType,
      description:
        'Connects the store’s own WhatsApp number with what Embedded Signup returned, then submits the platform’s templates to Meta.',
      authScopes: requireStoreArea('settings', 'edit'),
      args: {
        storeId: t.arg.id({ required: true }),
        code: t.arg.string({ required: true }),
        wabaId: t.arg.id({ required: true }),
        phoneNumberId: t.arg.id({ required: true }),
      },
      resolve: (_root, { storeId, code, wabaId, phoneNumberId }, context) =>
        runStoreAudited(
          context,
          storeId,
          async (database, userId) => {
            const connection = await connectApp(
              { ...readAppConnectionDependencies(context), database },
              userId,
              storeId,
              'whatsapp',
              { mode: 'live', credentials: { code, wabaId, phoneNumberId } },
            );
            // The templates go to Meta once the number is saved; one Meta refuses is kept to
            // submit again, and Graph out of reach leaves them all to "Submit again".
            const origin = await readTemplateOrigin(context, storeId);
            if (origin) {
              await submitWhatsappTemplates(
                { database, cipher: context.cipher, graph: context.messagingApps.whatsapp.graph },
                storeId,
                origin,
              ).catch(() => []);
            }
            return connection;
          },
          () => ({
            action: 'store.appConnected',
            details: { app: 'WhatsApp Business', mode: 'live' },
          }),
        ),
    }),
    retryWhatsappTemplates: t.field({
      type: [WhatsappTemplateType],
      description: 'Submits again the templates Meta rejected or never took.',
      authScopes: requireStoreArea('settings', 'edit'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: async (_root, { storeId }, context) => {
        const userId = requireViewer(context).viewer.userId;
        const origin = await readTemplateOrigin(context, storeId);
        // A store shoppers cannot reach yet has no address for the link buttons: nothing goes.
        return (
          origin
            ? retryWhatsappTemplates(
                {
                  database: context.database,
                  cipher: context.cipher,
                  graph: context.messagingApps.whatsapp.graph,
                },
                userId,
                storeId,
                origin,
              )
            : listWhatsappTemplates(context.database, userId, storeId)
        ).catch(rethrowAsGraphqlError);
      },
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
