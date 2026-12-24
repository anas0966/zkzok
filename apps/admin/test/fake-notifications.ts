// The store's notification settings in memory for the admin's jsdom tests (P4-09b): the four
// customer messages and their changes, the preview (refused for an unknown variable, as the
// API refuses it), and the member's own alerts.
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';

/** A message's texts in one language. */
interface FakeTexts {
  subject: string | null;
  heading: string | null;
  body: string | null;
}

/** A customer message as the API answers it. */
interface FakeMessageSetting {
  message: string;
  emailEnabled: boolean;
  whatsappEnabled: boolean;
  ar: FakeTexts;
  en: FakeTexts;
}

/** The fake store's messages and alerts, and the saves the API received. */
export const fakeNotifications = {
  messages: [] as FakeMessageSetting[],
  alerts: [] as { alert: string; enabled: boolean; available: boolean }[],
  saves: [] as Record<string, unknown>[],
};

/**
 * Puts the messages and alerts back as a store that never changed them has them.
 *
 * @returns Nothing.
 */
export function resetFakeNotifications(): void {
  const empty = (): FakeTexts => ({ subject: null, heading: null, body: null });
  fakeNotifications.messages = [
    ['orderConfirmation', true, true],
    ['shippingUpdate', true, true],
    ['orderCancelled', true, false],
    ['orderRefunded', true, false],
    ['abandonedCheckout', true, true],
  ].map(([message, emailEnabled, whatsappEnabled]) => ({
    message: String(message),
    emailEnabled: emailEnabled === true,
    whatsappEnabled: whatsappEnabled === true,
    ar: empty(),
    en: empty(),
  }));
  fakeNotifications.alerts = [
    { alert: 'newOrder', enabled: true, available: true },
    { alert: 'lowStock', enabled: true, available: false },
  ];
  fakeNotifications.saves = [];
}

/**
 * Reads a texts input as the API keeps it.
 *
 * @param input - The input, if any.
 * @returns The texts.
 */
function readFakeTexts(input: unknown): FakeTexts {
  const texts = (input ?? {}) as Record<string, unknown>;
  const readPart = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
  return {
    subject: readPart(texts['subject']),
    heading: readPart(texts['heading']),
    body: readPart(texts['body']),
  };
}

/**
 * Answers the notification settings' operations.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another screen's operation.
 */
export function answerNotificationsGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  if (query.includes('query StoreMessageSettings')) {
    return buildGraphqlReply({ storeMessageSettings: fakeNotifications.messages });
  }
  if (query.includes('mutation SaveStoreMessageSetting')) {
    const input = (variables['input'] ?? {}) as Record<string, unknown>;
    fakeNotifications.saves.push({ message: variables['message'], ...input });
    const setting = fakeNotifications.messages.find((row) => row.message === variables['message']);
    if (!setting) return buildGraphqlRefusal('VALIDATION', 'message');
    setting.emailEnabled = input['emailEnabled'] === true;
    setting.whatsappEnabled = input['whatsappEnabled'] === true;
    if (input['ar'] || input['en']) {
      setting.ar = readFakeTexts(input['ar']);
      setting.en = readFakeTexts(input['en']);
    }
    return buildGraphqlReply({ saveStoreMessageSetting: setting });
  }
  if (query.includes('query StoreMessagePreview')) {
    const texts = readFakeTexts(variables['texts']);
    if (JSON.stringify(texts).includes('{wrong}'))
      return buildGraphqlRefusal('VALIDATION', 'ar.subject');
    const heading = (texts.heading ?? 'Thanks for your order, {customer_name}').replace(
      '{customer_name}',
      'Ahmad',
    );
    return buildGraphqlReply({
      storeMessagePreview: {
        subject: texts.subject ?? 'Order #1042 confirmed',
        html: `<!doctype html><html><body><h1>${heading}</h1></body></html>`,
      },
    });
  }
  if (query.includes('query StoreAlertPreferences')) {
    return buildGraphqlReply({ storeAlertPreferences: fakeNotifications.alerts });
  }
  if (query.includes('mutation SaveStoreAlertPreference')) {
    const alert = fakeNotifications.alerts.find((row) => row.alert === variables['alert']);
    if (alert) alert.enabled = variables['enabled'] === true;
    return buildGraphqlReply({ saveStoreAlertPreference: fakeNotifications.alerts });
  }
  return null;
}
