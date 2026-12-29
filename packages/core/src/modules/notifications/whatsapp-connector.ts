/**
 * The WhatsApp Business app's connector (P5-10, ADR-0033): a store connects its own number
 * through Meta's Embedded Signup. The code the flow returns is exchanged for the business
 * token, the number is read and registered, and the platform's app subscribes to the
 * account's webhooks: Meta's documented onboarding for a Tech Provider.
 * @module notifications
 */
import { randomInt } from 'node:crypto';
import type {
  AppConnector,
  AppCredentialExchange,
  AppCredentialProblem,
} from '@zkzok/app-sdk/connections';
import { MetaGraphError, requestMetaGraph, type MetaGraphOptions } from './whatsapp-graph.ts';

/** The platform's Meta app, as Embedded Signup and the token exchange need it. */
export interface WhatsappConnectorOptions extends MetaGraphOptions {
  /** The Meta app's id (`WHATSAPP_APP_ID`). */
  readonly appId: string;
  /** The Meta app's secret (`WHATSAPP_APP_SECRET`); never leaves the server. */
  readonly appSecret: string;
}

/** What a connected number keeps (sealed): the token, its account and number, the PIN. */
export interface WhatsappNumberCredentials {
  readonly businessToken: string;
  readonly wabaId: string;
  readonly phoneNumberId: string;
  readonly displayPhoneNumber: string;
  readonly verifiedName: string;
  /** The number's two-step verification PIN, set when it was registered. */
  readonly pin: string;
}

/** Meta's ids are digits. */
const GRAPH_ID = /^\d{1,30}$/u;

/** WhatsApp Manager, where the merchant sees their number and its limits. */
const WHATSAPP_MANAGER_URL = 'https://business.facebook.com/wa/manage/home/';

/**
 * Reads a connected number's credentials, as they were sealed.
 *
 * @param credentials - The opened credentials.
 * @returns The number's credentials, or `null` when one is missing.
 */
export function readWhatsappNumberCredentials(
  credentials: Readonly<Record<string, string>>,
): WhatsappNumberCredentials | null {
  const {
    businessToken = '',
    wabaId = '',
    phoneNumberId = '',
    displayPhoneNumber = '',
    verifiedName = '',
    pin = '',
  } = credentials;
  return businessToken && wabaId && phoneNumberId
    ? { businessToken, wabaId, phoneNumberId, displayPhoneNumber, verifiedName, pin }
    : null;
}

/**
 * Turns a Graph failure into why the connection was refused.
 *
 * @param error - What the request threw.
 * @returns `unreachable` when Graph could not answer, `invalid` otherwise.
 */
function describeGraphFailure(error: unknown): AppCredentialProblem {
  return error instanceof MetaGraphError && !error.isUnreachable() ? 'invalid' : 'unreachable';
}

/**
 * Reads a number's display number and verified name with the business token.
 *
 * @param options - Graph's options.
 * @param phoneNumberId - The number.
 * @param token - The business token.
 * @returns The number as WhatsApp shows it, and the name.
 * @throws MetaGraphError when Graph refuses or cannot be reached.
 */
async function readWhatsappNumber(
  options: MetaGraphOptions,
  phoneNumberId: string,
  token: string,
): Promise<{ readonly displayPhoneNumber: string; readonly verifiedName: string }> {
  const number = await requestMetaGraph(options, {
    method: 'GET',
    path: `/${phoneNumberId}`,
    token,
    query: { fields: 'display_phone_number,verified_name' },
  });
  return {
    displayPhoneNumber:
      typeof number['display_phone_number'] === 'string' ? number['display_phone_number'] : '',
    verifiedName: typeof number['verified_name'] === 'string' ? number['verified_name'] : '',
  };
}

/**
 * Builds the WhatsApp Business app's connector.
 *
 * @param options - The Meta app's id and secret, Graph's version, origin and fetch.
 * @returns The connector: the merchant submits Embedded Signup's code, account and number.
 * @see connectApp - saves what `exchangeCredentials` keeps.
 */
export function createWhatsappConnector(options: WhatsappConnectorOptions): AppConnector {
  return {
    credentialFields: [
      { name: 'code', secret: true },
      { name: 'wabaId', secret: false },
      { name: 'phoneNumberId', secret: false },
    ],
    currencies: [],
    readDashboardUrl: () => WHATSAPP_MANAGER_URL,
    async exchangeCredentials(submitted): Promise<AppCredentialExchange | AppCredentialProblem> {
      const { code = '', wabaId = '', phoneNumberId = '' } = submitted;
      if (!GRAPH_ID.test(wabaId) || !GRAPH_ID.test(phoneNumberId)) return 'invalid';
      try {
        // 1. The code (valid 5 minutes) for the business token.
        const exchanged = await requestMetaGraph(options, {
          method: 'GET',
          path: '/oauth/access_token',
          query: { client_id: options.appId, client_secret: options.appSecret, code },
        });
        const businessToken = exchanged['access_token'];
        if (typeof businessToken !== 'string' || businessToken === '') return 'invalid';
        const number = await readWhatsappNumber(options, phoneNumberId, businessToken);
        // 2. The number for Cloud API, with a two-step verification PIN of six digits.
        const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
        await requestMetaGraph(options, {
          method: 'POST',
          path: `/${phoneNumberId}/register`,
          token: businessToken,
          body: { messaging_product: 'whatsapp', pin },
        });
        return {
          credentials: { businessToken, wabaId, phoneNumberId, ...number, pin },
          publicKey: number.displayPhoneNumber || null,
          secretHint: businessToken.slice(-4),
        };
      } catch (error) {
        return describeGraphFailure(error);
      }
    },
    async checkCredentials(credentials) {
      const number = readWhatsappNumberCredentials(credentials);
      if (!number) return 'invalid';
      try {
        await readWhatsappNumber(options, number.phoneNumberId, number.businessToken);
        return null;
      } catch (error) {
        return describeGraphFailure(error);
      }
    },
    async registerWebhook(credentials) {
      // 3. The platform's app subscribes to the account's webhooks; the account's id is kept
      // as the webhook's, to find the store when Meta writes.
      const number = readWhatsappNumberCredentials(credentials);
      if (!number) throw new MetaGraphError(null, 400);
      await requestMetaGraph(options, {
        method: 'POST',
        path: `/${number.wabaId}/subscribed_apps`,
        token: number.businessToken,
      });
      return { id: number.wabaId, secret: null };
    },
    async removeWebhook(credentials, _mode, webhookId) {
      const number = readWhatsappNumberCredentials(credentials);
      if (!number) return;
      await requestMetaGraph(options, {
        method: 'DELETE',
        path: `/${webhookId}/subscribed_apps`,
        token: number.businessToken,
      });
    },
  };
}

/** The stores' own WhatsApp numbers (P5-10): Meta's app, or the simulator locally. */
export interface WhatsappSetup {
  /** The WhatsApp Business app's connector; `null` without the platform's Meta app. */
  readonly connector: AppConnector | null;
  /** Graph's version, origin and fetch (the simulator's locally). */
  readonly graph: MetaGraphOptions;
  /** Signs Meta's webhooks; empty without the Meta app. */
  readonly appSecret: string;
  /** Meta's webhook setup check. */
  readonly verifyToken: string;
  /** What the admin's Embedded Signup needs (public values), or `null` when unavailable. */
  readonly signup: {
    readonly appId: string;
    readonly configId: string;
    /** The simulator's window stands in for Meta's. */
    readonly simulated: boolean;
  } | null;
}
