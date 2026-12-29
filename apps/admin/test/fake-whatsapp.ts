// The WhatsApp Business app in memory for the admin's jsdom tests (P5-10, part 2): Embedded
// Signup's mode, connecting a number (an expired code is refused), the platform templates
// with Meta's review, sending the rejected ones again, and the latest messages.
import { addFakeConnection, fakeApps } from './fake-apps.ts';
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';

/** A template as the API returns it. */
interface FakeWhatsappTemplate {
  message: string;
  name: string;
  language: 'ar' | 'en';
  category: string;
  status: 'approved' | 'pending' | 'rejected' | 'paused' | 'disabled' | 'failed';
  reason: string | null;
  updatedAt: string;
}

/** A message as the API returns it. */
interface FakeWhatsappSend {
  id: string;
  purpose: string;
  recipientMask: string;
  status: 'sent' | 'failed';
  deliveryStatus: 'delivered' | 'read' | 'failed' | null;
  sentAt: string;
  deliveryUpdatedAt: string | null;
}

/** The platform's templates, in its order. */
const PLATFORM_TEMPLATES = [
  ['orderConfirmation', 'order_confirmed', 'utility'],
  ['shippingUpdate', 'order_shipped', 'utility'],
  ['orderCancelled', 'order_cancelled', 'utility'],
  ['orderRefunded', 'order_refunded', 'utility'],
  ['abandonedCheckout', 'cart_reminder', 'marketing'],
] as const;

/** The fake's state. */
export const fakeWhatsapp: {
  /** `true` with the simulator, `false` with Meta's app, `null` without one. */
  simulated: boolean | null;
  templates: FakeWhatsappTemplate[];
  sends: FakeWhatsappSend[];
  /** What each connect sent. */
  connects: Record<string, unknown>[];
  retries: number;
} = { simulated: true, templates: [], sends: [], connects: [], retries: 0 };

/**
 * Resets the fake: the simulator, nothing connected.
 */
export function resetFakeWhatsapp(): void {
  fakeWhatsapp.simulated = true;
  fakeWhatsapp.templates = [];
  fakeWhatsapp.sends = [];
  fakeWhatsapp.connects = [];
  fakeWhatsapp.retries = 0;
}

/**
 * Sets the platform's templates in the fake, each language with a status.
 *
 * @param status - Every template's status, unless `change` says otherwise.
 * @param change - Statuses by template name and language, e.g. `order_shipped:ar`.
 */
export function setFakeWhatsappTemplates(
  status: FakeWhatsappTemplate['status'],
  change: Readonly<Record<string, FakeWhatsappTemplate['status']>> = {},
): void {
  fakeWhatsapp.templates = PLATFORM_TEMPLATES.flatMap(([message, name, category]) =>
    (['ar', 'en'] as const).map((language) => {
      const own = change[`${name}:${language}`] ?? status;
      return {
        message,
        name,
        language,
        category,
        status: own,
        reason: own === 'rejected' ? 'INVALID_FORMAT' : null,
        updatedAt: '2026-12-29T09:00:00.000Z',
      };
    }),
  );
}

/**
 * Connects the store's number in the fake, as if done earlier.
 */
export function addFakeWhatsappNumber(): void {
  addFakeConnection('whatsapp', {
    mode: 'live',
    publicKey: '+962 79 000 0000',
    secretHint: 'a1b2',
    webhookUrl: '',
    currencies: [],
  });
}

/**
 * Answers the WhatsApp app's operations, or `null` for other operations.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null`.
 */
export function answerWhatsappGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  if (query.includes('query WhatsappApp')) {
    return buildGraphqlReply({
      whatsappSignup:
        fakeWhatsapp.simulated === null ? null : { simulated: fakeWhatsapp.simulated },
      whatsappTemplates: fakeWhatsapp.templates,
      whatsappSends: fakeWhatsapp.sends,
    });
  }
  if (query.includes('mutation ConnectWhatsappNumber')) {
    fakeWhatsapp.connects.push({ ...variables });
    if (variables['code'] === 'sim_expired') return buildGraphqlRefusal('CREDENTIALS_INVALID');
    addFakeWhatsappNumber();
    setFakeWhatsappTemplates('pending');
    return buildGraphqlReply({
      connectWhatsappNumber: fakeApps.connections.find((row) => row.appId === 'whatsapp'),
    });
  }
  if (query.includes('mutation RetryWhatsappTemplates')) {
    fakeWhatsapp.retries += 1;
    fakeWhatsapp.templates = fakeWhatsapp.templates.map((template) =>
      template.status === 'rejected' || template.status === 'failed'
        ? { ...template, status: 'pending', reason: null }
        : template,
    );
    return buildGraphqlReply({ retryWhatsappTemplates: fakeWhatsapp.templates });
  }
  return null;
}
