/**
 * The billing gateway and the owner's billing notices as the GraphQL context and the apps name
 * them (P5-12, ADR-0035), with no import of their own: the context, the API, the worker and the
 * billing module all use them without a cycle. The billing module implements them.
 * @module billing
 */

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
   * @param request - The account, its contact, a known customer, and where to come back: the
   *   gateway's page returns there with `?setup=<setupRef>` once the card is saved.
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

/** What the engine tells the owner about (email and WhatsApp, P5-12 part 2). */
export interface BillingNotice {
  readonly kind: 'paid' | 'failed' | 'retryFailed' | 'locked' | 'trialEnded';
  readonly accountId: string;
  readonly storeId: string;
  readonly invoiceId: string | null;
}

/** Where the engine sends what it tells the owner. */
export type BillingNotifier = (notice: BillingNotice) => Promise<void>;
