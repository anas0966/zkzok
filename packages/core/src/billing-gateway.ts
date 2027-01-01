/**
 * The billing gateway (its contract is `@zkzok/app-sdk/billing`) and the owner's billing
 * notices as the GraphQL context and the apps name them (P5-12, ADR-0035), with no import of
 * a module: the context, the API, the worker and the billing module all use them without a
 * cycle.
 * @module billing
 */

import type { TenantTransaction } from '@zkzok/db';

export type { BillingGateway, GatewayCharge, SavedCard } from '@zkzok/app-sdk/billing';

/** What the engine tells the owner about (email and WhatsApp, P5-12 part 2). */
export interface BillingNotice {
  readonly kind: 'paid' | 'failed' | 'retryFailed' | 'locked' | 'trialEnded';
  readonly accountId: string;
  readonly storeId: string;
  readonly invoiceId: string | null;
}

/**
 * Where the engine sends what it tells the owner, in the transaction that made the change: the
 * platform records it in the outbox (`recordBillingNotice`), so it is sent once committed.
 */
export type BillingNotifier = (notice: BillingNotice, tx: TenantTransaction) => Promise<void>;
