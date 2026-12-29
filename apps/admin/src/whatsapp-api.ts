/**
 * GraphQL operations of the WhatsApp Business app (P5-10, part 2, ADR-0033), typed from the
 * API's schema (ADR-0015): Embedded Signup's settings, connecting the number with what Meta's
 * window returned, the platform templates in the store's account with Meta's review, sending
 * them again, and the latest messages with their delivery.
 * @module admin
 */
import { APP_CONNECTION_FIELDS, type AppConnectionRecord } from './apps-api.ts';
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf } from './graphql/tada.ts';

/** The app's id in the catalog. */
export const WHATSAPP_APP_ID = 'whatsapp';

/** The connect window's address, under the API on the admin's own origin. */
const WHATSAPP_SIGNUP_URL = '/api/messaging/v1/whatsapp/signup';

const WHATSAPP_TEMPLATE_FIELDS = parseGraphql(`
  fragment WhatsappTemplateFields on WhatsappTemplate {
    message name language category status reason updatedAt
  }
`);

const WHATSAPP_APP = parseGraphql(
  `
  query WhatsappApp($storeId: ID!) {
    whatsappSignup(storeId: $storeId) { simulated }
    whatsappTemplates(storeId: $storeId) { ...WhatsappTemplateFields }
    whatsappSends(storeId: $storeId) {
      id purpose recipientMask status deliveryStatus sentAt deliveryUpdatedAt
    }
  }
`,
  [WHATSAPP_TEMPLATE_FIELDS],
);

const CONNECT_WHATSAPP_NUMBER = parseGraphql(
  `
  mutation ConnectWhatsappNumber(
    $storeId: ID!, $code: String!, $wabaId: ID!, $phoneNumberId: ID!
  ) {
    connectWhatsappNumber(
      storeId: $storeId, code: $code, wabaId: $wabaId, phoneNumberId: $phoneNumberId
    ) { ...AppConnectionFields }
  }
`,
  [APP_CONNECTION_FIELDS],
);

const RETRY_WHATSAPP_TEMPLATES = parseGraphql(
  `
  mutation RetryWhatsappTemplates($storeId: ID!) {
    retryWhatsappTemplates(storeId: $storeId) { ...WhatsappTemplateFields }
  }
`,
  [WHATSAPP_TEMPLATE_FIELDS],
);

/** What the app's page reads at once. */
export type WhatsappAppRecord = ResultOf<typeof WHATSAPP_APP>;

/** A platform template in the store's account, with Meta's review. */
export type WhatsappTemplateRecord = WhatsappAppRecord['whatsappTemplates'][number];

/** A template's review status. */
export type WhatsappTemplateStatusValue = WhatsappTemplateRecord['status'];

/** One of the latest messages, with what Meta reported. */
export type WhatsappSendRecord = WhatsappAppRecord['whatsappSends'][number];

/** Each review status's badge (the app's page and 47). */
export const WHATSAPP_TEMPLATE_BADGES = {
  approved: 'success',
  pending: 'warning',
  rejected: 'destructive',
  paused: 'warning',
  disabled: 'destructive',
  failed: 'destructive',
} as const satisfies Record<WhatsappTemplateStatusValue, string>;

/** The statuses from worst to best: a message shows its least ready language. */
const TEMPLATE_STATUS_ORDER: readonly WhatsappTemplateStatusValue[] = [
  'rejected',
  'failed',
  'disabled',
  'paused',
  'pending',
  'approved',
];

/** What Meta's window (or the simulator's) hands back to connect the number. */
export interface WhatsappSignupResult {
  readonly code: string;
  readonly wabaId: string;
  readonly phoneNumberId: string;
}

/**
 * The query key of the app's page data (47 reads the templates from it too).
 *
 * @param storeId - The store.
 * @returns The key.
 */
export function buildWhatsappAppQueryKey(storeId: string): unknown[] {
  return ['whatsappApp', storeId];
}

/**
 * Reads the app's page: the signup's mode, the templates and the latest messages.
 *
 * @param storeId - The store.
 * @returns What the page shows.
 */
export async function requestWhatsappApp(storeId: string): Promise<WhatsappAppRecord> {
  return requestGraphql(WHATSAPP_APP, { storeId });
}

/**
 * Connects the store's number with what Meta's window returned; the API exchanges the code,
 * registers the number and submits the platform's templates.
 *
 * @param storeId - The store.
 * @param result - Meta's code, the account and the number.
 * @returns The connection.
 * @throws GraphqlRequestError `CREDENTIALS_INVALID` (an expired code, an account another store
 *   has), `PROVIDER_UNREACHABLE`.
 * @see buildWhatsappAppQueryKey - the reads it changes, with the connections.
 */
export async function submitWhatsappNumber(
  storeId: string,
  result: WhatsappSignupResult,
): Promise<AppConnectionRecord> {
  return (await requestGraphql(CONNECT_WHATSAPP_NUMBER, { storeId, ...result }))
    .connectWhatsappNumber;
}

/**
 * Sends Meta again the templates it rejected or never took.
 *
 * @param storeId - The store.
 * @returns The templates.
 */
export async function submitWhatsappTemplatesRetry(
  storeId: string,
): Promise<WhatsappTemplateRecord[]> {
  return (await requestGraphql(RETRY_WHATSAPP_TEMPLATES, { storeId })).retryWhatsappTemplates;
}

/**
 * Builds the connect window's address.
 *
 * @param state - The random value the window echoes with its result.
 * @param locale - The admin's language, for the window's texts.
 * @returns The address.
 */
export function buildWhatsappSignupUrl(state: string, locale: string): string {
  return `${WHATSAPP_SIGNUP_URL}?${new URLSearchParams({ state, lang: locale }).toString()}`;
}

/**
 * Reads a store message's template status for 47: the least ready of its languages, since a
 * customer in that language gets the platform's number until it is approved.
 *
 * @param templates - The store's templates.
 * @param message - The store message.
 * @returns The status, or `null` when no template carries it.
 */
export function readWhatsappMessageStatus(
  templates: readonly Pick<WhatsappTemplateRecord, 'message' | 'status'>[],
  message: WhatsappTemplateRecord['message'],
): WhatsappTemplateStatusValue | null {
  const statuses = new Set(
    templates.filter((template) => template.message === message).map((row) => row.status),
  );
  return TEMPLATE_STATUS_ORDER.find((status) => statuses.has(status)) ?? null;
}
