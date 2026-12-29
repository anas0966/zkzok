/**
 * What every connectable app shares (ADR-0031, ADR-0032): a payment app and a shipping app are
 * both connected to a store with the merchant's own keys, checked with the provider, and both
 * send the store's events to a webhook signed the same way.
 * @module app-sdk
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

/** An app's mode: test keys and sandbox, or the real account. */
export const APP_MODES = ['test', 'live'] as const;
export type AppMode = (typeof APP_MODES)[number];

/** One credential an app asks the merchant for, e.g. a secret key or an account number. */
export interface AppCredentialField {
  /** Its name in the credentials, e.g. `secretKey`. */
  readonly name: string;
  /** Whether it is secret: never shown again, only its last 4 characters. */
  readonly secret: boolean;
}

/** Why an app refused a merchant's keys. */
export type AppCredentialProblem =
  /** The provider did not accept them. */
  | 'invalid'
  /** A test key in live mode, or the other way round. */
  | 'modeMismatch'
  /** The provider could not be reached; nothing was saved. */
  | 'unreachable';

/** Where an app sends a store's events, as registered at the provider. */
export interface AppWebhookRegistration {
  /** The provider's id of the endpoint, to remove it later; `null` when there is none. */
  readonly id: string | null;
  /** The endpoint's signing secret, when the provider gives one. */
  readonly secret: string | null;
}

/** A store's connection to an app: what its provider is built from. */
export interface AppConnection {
  readonly mode: AppMode;
  /** The merchant's credentials, by field name (decrypted, server-side only). */
  readonly credentials: Readonly<Record<string, string>>;
  readonly webhook: AppWebhookRegistration;
  /** The store's webhook address at the platform. */
  readonly webhookUrl: string;
}

/**
 * What an app keeps once the merchant's submission is exchanged at the provider (P5-10): the
 * credentials to seal, the one shown in full (a phone number, a public key) and the secret's
 * last characters for the hint.
 */
export interface AppCredentialExchange {
  readonly credentials: Readonly<Record<string, string>>;
  readonly publicKey: string | null;
  readonly secretHint: string;
}

/**
 * An app as the platform connects it to a store: what it asks the merchant for, how it checks
 * the keys and registers its webhook. Each kind of app adds what it does with the connection
 * (a payment app's provider, a shipping app's carrier).
 */
export interface AppConnector {
  readonly credentialFields: readonly AppCredentialField[];
  /**
   * Turns what the merchant submitted into the credentials to keep, at the provider, for an
   * app the merchant connects without pasting keys (WhatsApp's Embedded Signup code, P5-10).
   * Apps whose keys are kept as typed leave it out.
   *
   * @param submitted - The submission, by field name.
   * @param mode - The mode chosen.
   * @returns The credentials to keep, or why the provider refused them.
   */
  exchangeCredentials?(
    submitted: Readonly<Record<string, string>>,
    mode: AppMode,
  ): Promise<AppCredentialExchange | AppCredentialProblem>;
  /** The ISO currencies it works in (charges or quotes); the app is offered only for these. */
  readonly currencies: readonly string[];
  /**
   * The provider's dashboard for an account of a mode, where the merchant sees what the
   * platform cannot read (P5-07).
   *
   * @param mode - Test or live.
   * @returns The address.
   */
  readDashboardUrl(mode: AppMode): string;
  /**
   * Checks the merchant's keys with the provider, and that they belong to the mode.
   *
   * @param credentials - The keys, by field name.
   * @param mode - The mode chosen.
   * @returns `null` when accepted, else why not.
   */
  checkCredentials(
    credentials: Readonly<Record<string, string>>,
    mode: AppMode,
  ): Promise<AppCredentialProblem | null>;
  /**
   * Registers the store's webhook address at the provider, when it has such an endpoint.
   *
   * @param credentials - The keys.
   * @param mode - The mode.
   * @param url - The store's webhook address.
   * @returns The endpoint's id and secret (both `null` when the provider sends to a URL given
   *   with each request).
   */
  registerWebhook(
    credentials: Readonly<Record<string, string>>,
    mode: AppMode,
    url: string,
  ): Promise<AppWebhookRegistration>;
  /**
   * Removes a webhook endpoint registered before (when the merchant disconnects or replaces
   * their keys).
   *
   * @param credentials - The keys it was registered with.
   * @param mode - The mode.
   * @param webhookId - The endpoint's id.
   * @returns Resolves once removed.
   */
  removeWebhook(
    credentials: Readonly<Record<string, string>>,
    mode: AppMode,
    webhookId: string,
  ): Promise<void>;
}

/** How old a webhook may be (seconds) before it counts as replayed. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

/** The header carrying a webhook's signature. */
export const WEBHOOK_SIGNATURE_HEADER = 'x-zkzok-signature';

/**
 * Signs a webhook body the way providers commonly do: `t=<seconds>,v1=<HMAC-SHA256 of
 * "<seconds>.<body>">`.
 *
 * @param secret - The shared webhook secret.
 * @param body - The raw body.
 * @param now - The moment of signing.
 * @returns The header's value.
 * @see verifyWebhookSignature - its check.
 */
export function signWebhookBody(secret: string, body: string, now: Date = new Date()): string {
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

/**
 * Checks a webhook signature in constant time, and that it was signed within the tolerance.
 *
 * @param secret - The shared webhook secret.
 * @param body - The raw body, as received.
 * @param header - The signature header's value.
 * @param now - The moment of checking.
 * @returns True when genuine and recent.
 * @see signWebhookBody - the signing.
 */
export function verifyWebhookSignature(
  secret: string,
  body: string,
  header: string | null,
  now: Date = new Date(),
): boolean {
  const parts = new Map(
    (header ?? '').split(',').map((part) => {
      const [key = '', ...value] = part.trim().split('=');
      return [key, value.join('=')] as const;
    }),
  );
  const timestamp = parts.get('t') ?? '';
  const signature = parts.get('v1') ?? '';
  if (!/^\d{1,12}$/u.test(timestamp) || !/^[0-9a-f]{64}$/u.test(signature)) return false;
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}
