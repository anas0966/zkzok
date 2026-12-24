/**
 * GraphQL operations of the notifications screen (Figma 47, P4-09b), typed from the API's
 * schema (ADR-0015): the store's customer messages, their preview, and the member's own
 * store alerts.
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

const MESSAGE_SETTING_FIELDS = parseGraphql(`
  fragment StoreMessageSettingFields on StoreMessageSetting {
    message emailEnabled whatsappEnabled
    ar { subject heading body }
    en { subject heading body }
  }
`);

/** A customer message as screen 47 shows it. */
export type StoreMessageSettingRecord = ResultOf<typeof MESSAGE_SETTING_FIELDS>;

const MESSAGE_SETTINGS = parseGraphql(
  `query StoreMessageSettings($storeId: ID!) {
    storeMessageSettings(storeId: $storeId) { ...StoreMessageSettingFields }
  }`,
  [MESSAGE_SETTING_FIELDS],
);

const SAVE_MESSAGE_SETTING = parseGraphql(
  `mutation SaveStoreMessageSetting(
    $storeId: ID!
    $message: CustomerMessage!
    $input: StoreMessageSettingInput!
  ) {
    saveStoreMessageSetting(storeId: $storeId, message: $message, input: $input) {
      ...StoreMessageSettingFields
    }
  }`,
  [MESSAGE_SETTING_FIELDS],
);

/** What a message's save sends. */
export type StoreMessageSettingInput = VariablesOf<typeof SAVE_MESSAGE_SETTING>['input'];

/** A customer message's name. */
export type CustomerMessageName = VariablesOf<typeof SAVE_MESSAGE_SETTING>['message'];

const MESSAGE_PREVIEW = parseGraphql(`
  query StoreMessagePreview(
    $storeId: ID!
    $message: CustomerMessage!
    $locale: MessageLocale!
    $texts: MessageTextsInput
  ) {
    storeMessagePreview(storeId: $storeId, message: $message, locale: $locale, texts: $texts) {
      subject html
    }
  }
`);

/** What a preview asks for. */
export type StoreMessagePreviewInput = Omit<VariablesOf<typeof MESSAGE_PREVIEW>, 'storeId'>;

const ALERT_FIELDS = parseGraphql(`
  fragment MemberAlertPreferenceFields on MemberAlertPreference { alert enabled available }
`);

/** A store alert for the member asking. */
export type MemberAlertRecord = ResultOf<typeof ALERT_FIELDS>;

const ALERT_PREFERENCES = parseGraphql(
  `query StoreAlertPreferences($storeId: ID!) {
    storeAlertPreferences(storeId: $storeId) { ...MemberAlertPreferenceFields }
  }`,
  [ALERT_FIELDS],
);

const SAVE_ALERT_PREFERENCE = parseGraphql(
  `mutation SaveStoreAlertPreference($storeId: ID!, $alert: StaffAlert!, $enabled: Boolean!) {
    saveStoreAlertPreference(storeId: $storeId, alert: $alert, enabled: $enabled) {
      ...MemberAlertPreferenceFields
    }
  }`,
  [ALERT_FIELDS],
);

/**
 * The query key of a store's notification settings.
 *
 * @param storeId - The store.
 * @param part - The messages, or the member's alerts.
 * @returns The key.
 */
export function buildNotificationsQueryKey(
  storeId: string,
  part: 'messages' | 'alerts',
): unknown[] {
  return ['notifications', storeId, part];
}

/**
 * Reads the store's customer messages.
 *
 * @param storeId - The store.
 * @returns The messages, in the screen's order.
 */
export async function requestStoreMessageSettings(
  storeId: string,
): Promise<StoreMessageSettingRecord[]> {
  return (await requestGraphql(MESSAGE_SETTINGS, { storeId })).storeMessageSettings;
}

/**
 * Saves a customer message's channels, and its texts when given.
 *
 * @param storeId - The store.
 * @param message - The message.
 * @param input - The channels and texts.
 * @returns The message after saving.
 */
export async function submitStoreMessageSetting(
  storeId: string,
  message: CustomerMessageName,
  input: StoreMessageSettingInput,
): Promise<StoreMessageSettingRecord> {
  return (await requestGraphql(SAVE_MESSAGE_SETTING, { storeId, message, input }))
    .saveStoreMessageSetting;
}

/**
 * Renders a message for a sample order with the texts being written.
 *
 * @param storeId - The store.
 * @param input - The message, the language and the texts.
 * @returns The subject and the email's HTML.
 */
export async function requestStoreMessagePreview(
  storeId: string,
  input: StoreMessagePreviewInput,
): Promise<{ readonly subject: string; readonly html: string }> {
  return (await requestGraphql(MESSAGE_PREVIEW, { storeId, ...input })).storeMessagePreview;
}

/**
 * Reads the store's alerts for the member asking.
 *
 * @param storeId - The store.
 * @returns The alerts.
 */
export async function requestStoreAlertPreferences(storeId: string): Promise<MemberAlertRecord[]> {
  return (await requestGraphql(ALERT_PREFERENCES, { storeId })).storeAlertPreferences;
}

/**
 * Turns one of the store's alerts on or off for the member asking.
 *
 * @param storeId - The store.
 * @param alert - The alert.
 * @param enabled - On or off.
 * @returns Their alerts.
 */
export async function submitStoreAlertPreference(
  storeId: string,
  alert: MemberAlertRecord['alert'],
  enabled: boolean,
): Promise<MemberAlertRecord[]> {
  return (await requestGraphql(SAVE_ALERT_PREFERENCE, { storeId, alert, enabled }))
    .saveStoreAlertPreference;
}
