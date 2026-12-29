/**
 * The billing gateway (P5-12, ADR-0035): where an account's card is saved and charged. We decide
 * when and how much; the gateway only saves a card on its own page and charges it while the
 * owner is away. Stripe's adapter arrives in P5-12 (1b); until then, and in every test, the
 * simulator plays the gateway: a card's last digits decide what its charge does, and a saved
 * card comes back as a token signed with the server's secret, so the API and the worker agree
 * on it without any shared store.
 * @module billing
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/** A card the gateway saved, as we keep it. */
export interface SavedCard {
  readonly customerRef: string;
  readonly methodRef: string;
  readonly brand: string;
  readonly last4: string;
  readonly expMonth: number;
  readonly expYear: number;
}

/** What a charge did. */
export interface GatewayCharge {
  readonly status: 'succeeded' | 'failed' | 'requiresAction';
  /** The charge as the gateway knows it. */
  readonly ref: string;
  /** Why the bank refused, when it did. */
  readonly declineCode: string | null;
  /** Where the owner confirms with their bank, when it asks. */
  readonly actionUrl: string | null;
}

/** The gateway as billing uses it. */
export interface BillingGateway {
  /** Its name, kept with each card and charge (`simulator`, `stripe`). */
  readonly id: string;
  /**
   * Opens the gateway's page where the owner saves a card.
   *
   * @param request - The account, its contact, a known customer, and where to come back.
   * @returns The page's address and the setup's reference.
   */
  startCardSetup(request: {
    readonly accountId: string;
    readonly email: string;
    readonly name: string;
    readonly customerRef: string | null;
    readonly returnUrl: string;
  }): Promise<{ readonly url: string; readonly setupRef: string }>;
  /**
   * Reads the card a finished setup saved.
   *
   * @param setupRef - The setup's reference, as the return address carries it.
   * @param accountId - The account it must belong to.
   * @returns The card, or null when the setup is not this account's or not finished.
   */
  readCardSetup(setupRef: string, accountId: string): Promise<SavedCard | null>;
  /**
   * Charges a saved card while the owner is away; the same key never charges twice.
   *
   * @param request - The card, the amount in cents (USD), the key and what it is for.
   * @returns What the charge did.
   */
  chargeCard(request: {
    readonly customerRef: string;
    readonly methodRef: string;
    readonly amountCents: number;
    readonly currency: string;
    readonly idempotencyKey: string;
    readonly description: string;
  }): Promise<GatewayCharge>;
}

/** The simulator's test cards: their last digits, and what charging them does. */
export const SIMULATED_BILLING_CARDS = {
  '4242': { brand: 'visa', result: 'succeeded', declineCode: null },
  '0002': { brand: 'visa', result: 'failed', declineCode: 'card_declined' },
  '9995': { brand: 'visa', result: 'failed', declineCode: 'insufficient_funds' },
  '0069': { brand: 'mastercard', result: 'failed', declineCode: 'expired_card' },
  '3220': { brand: 'visa', result: 'requiresAction', declineCode: null },
} as const;

/** One test card's last digits. */
export type SimulatedCardDigits = keyof typeof SIMULATED_BILLING_CARDS;

/**
 * Reads JSON text, or nothing when it is not JSON.
 *
 * @param text - The text.
 * @returns The value, or undefined.
 */
function readJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** A saved card as the simulator signs it into its setup reference. */
const SIMULATED_SETUP = z.object({
  accountId: z.uuid(),
  digits: z.enum(Object.keys(SIMULATED_BILLING_CARDS) as [SimulatedCardDigits]),
  nonce: z.string().regex(/^[0-9a-f]{16}$/u),
});

/**
 * Creates the simulator: its page lives at `pageUrl` (served by the API, P5-12 part 2), and
 * its setup references are signed with a key derived from the server's secret.
 *
 * @param options - The server's secret and the simulator page's address.
 * @param options.secret - The server's secret (`AUTH_SECRET`).
 * @param options.pageUrl - The page where a test card is chosen.
 * @returns The gateway, and how the page signs the card chosen.
 */
export function createSimulatedBillingGateway(options: {
  readonly secret: string;
  readonly pageUrl: string;
}): BillingGateway & {
  /**
   * Signs the card chosen on the simulator's page into a setup reference.
   *
   * @param accountId - The account.
   * @param digits - The test card's last digits.
   * @returns The reference the return address carries.
   */
  signCardSetup(accountId: string, digits: SimulatedCardDigits): string;
} {
  const key = createHmac('sha256', options.secret).update('billing-simulator').digest();
  const signPayload = (payload: string) =>
    createHmac('sha256', key).update(payload).digest('base64url');
  return {
    id: 'simulator',
    signCardSetup(accountId, digits) {
      const payload = Buffer.from(
        JSON.stringify({ accountId, digits, nonce: randomBytes(8).toString('hex') }),
      ).toString('base64url');
      return `${payload}.${signPayload(payload)}`;
    },
    startCardSetup(request) {
      const setupRef = `seti_sim_${randomBytes(12).toString('hex')}`;
      const url = new URL(options.pageUrl);
      url.searchParams.set('account', request.accountId);
      url.searchParams.set('return', request.returnUrl);
      return Promise.resolve({ url: url.toString(), setupRef });
    },
    readCardSetup(setupRef, accountId) {
      const [payload = '', signature = ''] = setupRef.split('.');
      const expected = Buffer.from(signPayload(payload));
      const given = Buffer.from(signature);
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
        return Promise.resolve(null);
      }
      const parsed = SIMULATED_SETUP.safeParse(
        readJson(Buffer.from(payload, 'base64url').toString('utf8')),
      );
      if (!parsed.success || parsed.data.accountId !== accountId) return Promise.resolve(null);
      const card = SIMULATED_BILLING_CARDS[parsed.data.digits];
      return Promise.resolve({
        customerRef: `cus_sim_${accountId.replaceAll('-', '').slice(0, 24)}`,
        methodRef: `pm_sim_${parsed.data.digits}_${parsed.data.nonce}`,
        brand: card.brand,
        last4: parsed.data.digits,
        expMonth: 12,
        expYear: new Date().getUTCFullYear() + 3,
      });
    },
    chargeCard(request) {
      const digits = /^pm_sim_(\d{4})_/u.exec(request.methodRef)?.[1] as
        SimulatedCardDigits | undefined;
      const card = digits ? SIMULATED_BILLING_CARDS[digits] : undefined;
      // The same key gives the same charge, as a real gateway's idempotency does.
      const ref = `ch_sim_${createHmac('sha256', key).update(request.idempotencyKey).digest('hex').slice(0, 24)}`;
      if (!card) {
        return Promise.resolve({
          status: 'failed',
          ref,
          declineCode: 'card_declined',
          actionUrl: null,
        });
      }
      return Promise.resolve({
        status: card.result,
        ref,
        declineCode: card.declineCode,
        actionUrl:
          card.result === 'requiresAction'
            ? `${options.pageUrl}?confirm=${encodeURIComponent(ref)}`
            : null,
      });
    },
  };
}
